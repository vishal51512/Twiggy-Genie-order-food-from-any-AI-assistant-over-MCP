import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { rateLimit } from "express-rate-limit";
import { db, digest, secret, profile } from "./commerce.js";

const SESSION = "twiggy_session";
const OAUTH = "twiggy_google_state";
const DAY = 86400000,
  TEN_MINUTES = 600000;
db.exec(`
CREATE TABLE IF NOT EXISTS google_accounts(sub TEXT PRIMARY KEY, user TEXT UNIQUE REFERENCES users(id));
CREATE TABLE IF NOT EXISTS google_flows(state TEXT PRIMARY KEY, nonce TEXT, verifier TEXT, expires INTEGER);
`);

function cookie(req, name) {
  const value = (req.headers.cookie || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(value || "") ? value : "";
}
function options(req) {
  return { httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" };
}
export function browserToken(req) {
  return cookie(req, SESSION);
}
export function revokeBrowser(req, res) {
  const previous = browserToken(req);
  if (previous)
    db.prepare("DELETE FROM sessions WHERE token=?").run(digest(previous));
  res.clearCookie(SESSION, options(req));
}
export function createBrowserSession(req, res, id) {
  const previous = browserToken(req);
  if (previous)
    db.prepare("DELETE FROM sessions WHERE token=?").run(digest(previous));
  const token = secret();
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
    digest(token),
    id,
    Date.now() + DAY,
  );
  res.set("Cache-Control", "no-store");
  res.cookie(SESSION, token, { ...options(req), maxAge: DAY });
}

const publicOrigin =
  process.env.TWIGGY_PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
const originOf = (req) =>
  publicOrigin
    ? new URL(publicOrigin).origin
    : req.protocol + "://" + req.get("host");
export function allowBrowserWrite(req, res, next) {
  const origin = req.get("Origin");
  if (
    req.get("Sec-Fetch-Site") === "cross-site" ||
    (origin && origin !== originOf(req))
  )
    return res
      .status(403)
      .json({ error: "Open Twiggy Genie directly to continue." });
  next();
}

const googleReady = Boolean(
  process.env.GOOGLE_CLIENT_ID &&
  process.env.GOOGLE_CLIENT_SECRET &&
  publicOrigin,
);
function googleClient() {
  const callback = new URL("/auth/google/callback", publicOrigin);
  if (
    callback.protocol !== "https:" &&
    !(
      callback.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(callback.hostname)
    )
  )
    throw Error("Google sign-in requires an HTTPS public origin.");
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    callback.href,
  );
}

function googleUser(claims, defaults) {
  const fromGoogle = db
    .prepare("SELECT user FROM google_accounts WHERE sub=?")
    .get(claims.sub);
  if (fromGoogle) return fromGoogle.user;
  const email = claims.email.toLowerCase();
  if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email))
    throw Error("email_exists");
  const id = secret();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO users(id,email,profile) VALUES(?,?,?)").run(
      id,
      email,
      JSON.stringify(profile.parse(defaults)),
    );
    db.prepare("INSERT INTO google_accounts VALUES(?,?)").run(claims.sub, id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return id;
}

export function installWebAuth(app, { defaults, page, getUser }) {
  const lock = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Please wait a minute and try again." },
  });
  app.get(["/", "/app", "/index.html"], (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!getUser(browserToken(req))) return res.redirect("/login");
    if (req.path !== "/app") return res.redirect("/app");
    res.sendFile(page("index.html"));
  });
  app.get(["/login", "/signup"], (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.switch !== "1" && getUser(browserToken(req)))
      return res.redirect("/app");
    res.sendFile(page("auth.html"));
  });
  app.get("/api/web/options", (_, res) => res.json({ google: googleReady }));
  app.post("/api/web/guest", lock, allowBrowserWrite, (req, res) => {
    const id = secret();
    db.prepare("INSERT INTO users(id,profile) VALUES(?,?)").run(
      id,
      JSON.stringify(profile.parse(defaults)),
    );
    createBrowserSession(req, res, id);
    res.json({});
  });
  app.get("/auth/google", lock, async (req, res) => {
    if (!googleReady) return res.redirect("/login?error=unavailable&switch=1");
    try {
      const client = googleClient();
      const state = secret(),
        nonce = secret();
      const { codeVerifier, codeChallenge } =
        await client.generateCodeVerifierAsync();
      db.prepare("DELETE FROM google_flows WHERE expires<=?").run(Date.now());
      db.prepare("INSERT INTO google_flows VALUES(?,?,?,?)").run(
        digest(state),
        nonce,
        codeVerifier,
        Date.now() + TEN_MINUTES,
      );
      res.set("Cache-Control", "no-store");
      res.cookie(OAUTH, state, { ...options(req), maxAge: TEN_MINUTES });
      res.redirect(
        client.generateAuthUrl({
          scope: ["openid", "email"],
          state,
          nonce,
          code_challenge: codeChallenge,
          code_challenge_method: CodeChallengeMethod.S256,
        }),
      );
    } catch {
      res.redirect("/login?error=unavailable&switch=1");
    }
  });
  app.get("/auth/google/callback", lock, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const state = cookie(req, OAUTH);
    res.clearCookie(OAUTH, options(req));
    try {
      if (
        !googleReady ||
        !state ||
        req.query.state !== state ||
        typeof req.query.code !== "string"
      )
        throw Error("invalid");
      const flow = db
        .prepare(
          "DELETE FROM google_flows WHERE state=? AND expires>? RETURNING nonce,verifier",
        )
        .get(digest(state), Date.now());
      if (!flow) throw Error("invalid");
      const client = googleClient();
      const { tokens } = await client.getToken({
        code: req.query.code,
        codeVerifier: flow.verifier,
      });
      const payload = (
        await client.verifyIdToken({
          idToken: tokens.id_token,
          audience: process.env.GOOGLE_CLIENT_ID,
        })
      ).getPayload();
      if (
        !payload?.sub ||
        !payload.email ||
        payload.email_verified !== true ||
        payload.nonce !== flow.nonce
      )
        throw Error("invalid");
      createBrowserSession(req, res, googleUser(payload, defaults));
      res.redirect("/app");
    } catch (e) {
      const reason =
        e.message === "email_exists" ? "email_exists" : "google_failed";
      res.redirect("/login?error=" + reason + "&switch=1");
    }
  });
}
