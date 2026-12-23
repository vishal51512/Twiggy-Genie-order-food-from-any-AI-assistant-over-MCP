import { transaction } from "./db.js";
import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { rateLimit } from "express-rate-limit";
import { sharedLimit, maintainExpired } from "./limits.js";
import { db, digest, secret, profile } from "./commerce.js";

const SESSION = "twiggy_session";
const OAUTH = "twiggy_google_state";
const DAY = 86400000,
  TEN_MINUTES = 600000;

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
export async function revokeBrowser(req, res) {
  const previous = browserToken(req);
  if (previous)
    await db
      .prepare("DELETE FROM twiggy_private.sessions WHERE token=?")
      .run(digest(previous));
  res.clearCookie(SESSION, options(req));
}
export async function createBrowserSession(req, res, id) {
  const previous = browserToken(req),
    token = secret();
  await transaction(async () => {
    if (previous)
      await db
        .prepare("DELETE FROM twiggy_private.sessions WHERE token=?")
        .run(digest(previous));
    await db
      .prepare(
        "INSERT INTO twiggy_private.sessions(token,user_id,expires) VALUES(?,?,?)",
      )
      .run(digest(token), id, Date.now() + DAY);
  });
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

async function googleUser(claims, defaults) {
  return transaction(async () => {
    const fromGoogle = await db
      .prepare("SELECT user_id FROM twiggy_private.google_accounts WHERE sub=?")
      .get(claims.sub);
    if (fromGoogle) return fromGoogle.user_id;
    const email = claims.email.toLowerCase();
    if (
      await db
        .prepare("SELECT 1 FROM twiggy_private.users WHERE email=?")
        .get(email)
    )
      throw Error("email_exists");
    const id = secret();
    await db
      .prepare(
        "INSERT INTO twiggy_private.users(id,email,profile) VALUES(?,?,?)",
      )
      .run(id, email, JSON.stringify(profile.parse(defaults)));
    await db
      .prepare("INSERT INTO twiggy_private.google_accounts VALUES(?,?)")
      .run(claims.sub, id);
    return id;
  });
}
export function installWebAuth(app, { defaults, page, getUser }) {
  const lock = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Please wait a minute and try again." },
  });
  const needsPreferences = (user) =>
    Boolean(user.email && !user.preferences_set);
  app.get(["/", "/app", "/index.html", "/preferences"], async (req, res) => {
    res.set("Cache-Control", "no-store");
    const user = await getUser(browserToken(req));
    if (!user) return res.redirect("/login");
    if (needsPreferences(user)) {
      if (req.path !== "/preferences") return res.redirect("/preferences");
      return res.sendFile(page("preferences.html"));
    }
    if (req.path !== "/app") return res.redirect("/app");
    res.sendFile(page("index.html"));
  });
  app.get(["/login", "/signup"], async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.switch !== "1") {
      const user = await getUser(browserToken(req));
      if (user)
        return res.redirect(needsPreferences(user) ? "/preferences" : "/app");
    }
    res.sendFile(page("auth.html"));
  });
  app.get("/api/web/options", (_, res) => res.json({ google: googleReady }));
  app.post(
    "/api/web/guest",
    lock,
    sharedLimit("web-guest-ip", (r) => r.ip, 30),
    allowBrowserWrite,
    async (req, res) => {
      const id = secret();
      await db
        .prepare("INSERT INTO twiggy_private.users(id,profile) VALUES(?,?)")
        .run(id, JSON.stringify(profile.parse(defaults)));
      await createBrowserSession(req, res, id);
      if (process.env.VERCEL)
        await maintainExpired().catch(() =>
          console.warn("Twiggy maintenance failed"),
        );
      res.json({});
    },
  );
  app.get("/auth/google", lock, async (req, res) => {
    if (!googleReady) return res.redirect("/login?error=unavailable&switch=1");
    try {
      const client = googleClient();
      const state = secret(),
        nonce = secret();
      const { codeVerifier, codeChallenge } =
        await client.generateCodeVerifierAsync();
      await db
        .prepare("DELETE FROM twiggy_private.google_flows WHERE expires<=?")
        .run(Date.now());
      await db
        .prepare("INSERT INTO twiggy_private.google_flows VALUES(?,?,?,?)")
        .run(digest(state), nonce, codeVerifier, Date.now() + TEN_MINUTES);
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
      const flow = await db
        .prepare(
          "DELETE FROM twiggy_private.google_flows WHERE state=? AND expires>? RETURNING nonce,verifier",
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
      await createBrowserSession(req, res, await googleUser(payload, defaults));
      res.redirect("/app");
    } catch (e) {
      const reason =
        e.message === "email_exists" ? "email_exists" : "google_failed";
      res.redirect("/login?error=" + reason + "&switch=1");
    }
  });
}
