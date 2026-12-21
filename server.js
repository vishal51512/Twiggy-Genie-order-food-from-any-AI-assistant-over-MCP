import { fileURLToPath } from "node:url";
import {
  allowBrowserWrite,
  browserToken,
  createBrowserSession,
  installWebAuth,
  revokeBrowser,
} from "./web-auth.js";
import { rateLimit } from "express-rate-limit";
import { cities, source } from "./catalogue.js";
import express from "express";
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  execute,
  group,
  db,
  profile,
  secret,
  digest,
  check,
  specs,
} from "./commerce.js";
import { connect } from "./client.js";
import { chat } from "./agent.js";
const app = express(),
  port = Number(process.env.PORT || 3000),
  base = "http://127.0.0.1:" + port;
app.disable("x-powered-by");
if (process.env.RENDER === "true") app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  next();
});
app.use(express.json({ limit: "12kb" }));
const getUser = (token) =>
  token
    ? db
        .prepare(
          "SELECT users.* FROM users JOIN sessions ON user=id WHERE token=? AND expires>?",
        )
        .get(digest(token), Date.now())
    : undefined;
const webDefaults = {
  city: cities[0],
  diet: "veg",
  address: "City centre",
  budget: 500,
  allergens: [],
};
installWebAuth(app, {
  defaults: webDefaults,
  page: (name) => fileURLToPath(new URL("./public/" + name, import.meta.url)),
  getUser,
});
app.use(express.static("public", { index: false }));
for (const [url, path] of Object.entries({
  "icons.js": "lucide/dist/umd/lucide.min.js",
  "sans.woff2":
    "@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  "italic.woff2": "@fontsource/fraunces/files/fraunces-latin-500-italic.woff2",
}))
  app.get("/" + url, (_, res) => res.sendFile(path, { root: "node_modules" }));
const derive = async (password, salt) =>
  (await promisify(scrypt)(password, salt, 64)).toString("hex");
function session(id, res) {
  const token = secret();
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
    digest(token),
    id,
    Date.now() + 86400000,
  );
  res.set("Cache-Control", "no-store").json({ token });
}
app.get("/api/config", (_, res) =>
  res.json({ cities, source, model: !!process.env.GENIE_API_KEY }),
);
app.use(
  ["/api/signup", "/api/login", "/api/web/signup", "/api/web/login"],
  rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Please wait a minute before signing in again." },
  }),
);
app.use(
  "/api/eval/token",
  rateLimit({
    windowMs: 60000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Please wait before creating more guest accounts." },
  }),
);
app.use(["/api/web/signup", "/api/web/login"], allowBrowserWrite);
app.post(
  [
    "/api/eval/token",
    "/api/signup",
    "/api/login",
    "/api/web/signup",
    "/api/web/login",
  ],
  async (req, res) => {
    const web = req.path.startsWith("/api/web/");
    const issue = (id) => {
      if (!web) return session(id, res);
      createBrowserSession(req, res, id);
      return res.json({});
    };
    let id = secret(),
      email = null,
      password = null;
    if (req.path != "/api/eval/token") {
      const credentials = z
        .object({
          email: z.email().max(250),
          password: z.string().min(8).max(100),
        })
        .parse(req.body);
      email = credentials.email.toLowerCase();
      const existing = db
        .prepare("SELECT * FROM users WHERE email=?")
        .get(email);
      password = await derive(credentials.password, existing?.id || id);
      if (req.path.endsWith("/login")) {
        check(
          existing?.password &&
            timingSafeEqual(
              Buffer.from(existing.password),
              Buffer.from(password),
            ),
          "Invalid login",
        );
        return issue(existing.id);
      }
      check(!existing, "Account already exists");
    }
    db.prepare(
      "INSERT INTO users(id,email,password,profile) VALUES(?,?,?,?)",
    ).run(
      id,
      email,
      password,
      JSON.stringify(
        profile.parse(web ? { ...webDefaults, ...req.body } : req.body),
      ),
    );
    return issue(id);
  },
);
app.use((req, res, next) => {
  const bearer = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  )?.[1];
  // External MCP clients still require the documented bearer token.
  req.token = bearer || (/^\/mcp\/?$/i.test(req.path) ? "" : browserToken(req));
  req.user = getUser(req.token);
  if (
    !bearer &&
    req.token &&
    !["GET", "HEAD", "OPTIONS"].includes(req.method)
  ) {
    let allowed = false;
    allowBrowserWrite(req, res, () => {
      allowed = true;
    });
    if (!allowed) return;
  }
  if (!req.user)
    return res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ error: "Sign in required" });
  res.set("Cache-Control", "no-store");
  next();
});
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "Twiggy", version: "1.0.0" });
  for (const [name, [description, input, outputSchema]] of Object.entries(
    specs,
  )) {
    server.registerTool(
      name,
      { description, inputSchema: z.strictObject(input), outputSchema },
      async (args) => {
        try {
          const data = execute(req.user.id, name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
          };
        }
      },
    );
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_, res) => res.sendStatus(405));
const states = new Map(),
  busy = new Set();
setInterval(() => {
  for (const [key, state] of states)
    if (state.active < Date.now() - 1800000 && !busy.has(key))
      states.delete(key);
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  db.prepare("DELETE FROM invites WHERE expires<=?").run(Date.now());
}, 600000).unref();
app.get("/api/profile", (req, res) =>
  res.json({ ...JSON.parse(req.user.profile), email: req.user.email }),
);
app.put("/api/profile", (req, res) => {
  const p = profile.parse(req.body);
  check(!busy.has(req.user.id), "Finish the current request first");
  db.prepare(
    "UPDATE users SET profile=?,preview=NULL,cart='{}' WHERE id=?",
  ).run(JSON.stringify(p), req.user.id);
  db.prepare("DELETE FROM invites WHERE owner=?").run(req.user.id);
  states.delete(req.user.id);
  res.json({ ...p, email: req.user.email });
});
app.post("/api/logout", (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token=?").run(digest(req.token));
  if (browserToken(req) === req.token) revokeBrowser(req, res);
  states.delete(req.user.id);
  res.json({});
});
app.post("/api/group/:action", (req, res) =>
  res.json(group(req.user.id, req.params.action, req.body)),
);
app.post("/api/tools/:name", (req, res) =>
  res.json(execute(req.user.id, req.params.name, req.body)),
);
app.get("/api/orders", (req, res) =>
  res.json(
    db
      .prepare(
        "SELECT * FROM orders WHERE user=? ORDER BY placed DESC LIMIT 30",
      )
      .all(req.user.id)
      .map((o) => ({
        ...JSON.parse(o.receipt),
        order_id: o.id,
        status: o.status,
      })),
  ),
);
app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let previous = "",
    ticks = 0;
  const timer = setInterval(() => {
    if (
      !db
        .prepare("SELECT 1 FROM sessions WHERE token=? AND expires>?")
        .get(digest(req.token), Date.now())
    )
      return res.end();
    const current = db
      .prepare("SELECT cart FROM users WHERE id=?")
      .get(req.user.id);
    const data = JSON.stringify({
      ...db
        .prepare(
          "SELECT id,status FROM orders WHERE user=? ORDER BY placed DESC,rowid DESC LIMIT 1",
        )
        .get(req.user.id),
      cartRevision: digest(current.cart),
    });
    if (data !== previous) {
      res.write("data: " + data + "\n\n");
      previous = data;
    } else if (++ticks % 15 === 0) res.write(": ping\n\n");
  }, 1000);
  res.on("close", () => clearInterval(timer));
});
app.post("/api/chat", async (req, res) => {
  const message = z.string().trim().min(1).max(500).parse(req.body.message),
    id = req.user.id;
  check(!busy.has(id), "Please wait for Genie");
  busy.add(id);
  res.set({
    "Content-Type": "application/x-ndjson",
    "X-Accel-Buffering": "no",
  });
  let client;
  const emit = (data) => res.write(JSON.stringify(data) + "\n");
  const sessionId = digest(req.token + (req.get("X-Genie-Conversation") || ""));
  const previous = states.get(id);
  const state =
    previous?.sessionId === sessionId && previous.active > Date.now() - 1800000
      ? previous
      : { sessionId };
  state.active = Date.now();
  states.set(id, state);
  try {
    client = await connect(base, req.token);
    const call = async (name, args = {}) => {
      emit({ tool: name });
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw Error(r.content[0].text);
      return r.structuredContent;
    };
    const reply = await chat(
      message,
      state,
      call,
      emit,
      JSON.parse(req.user.profile),
    );
    for (const word of reply.match(/\S+\s*/g) || []) {
      emit({ text: word });
      if (!process.env.FAST) await new Promise((r) => setTimeout(r, 19));
    }
  } catch (e) {
    state.pending = null;
    emit({ error: true, text: e.message.slice(0, 180) });
  } finally {
    busy.delete(id);
    res.end();
    await client?.close();
  }
});
app.use((err, req, res, next) =>
  res
    .status(400)
    .json({ error: err.issues?.[0]?.message || err.message.slice(0, 160) }),
);
app.listen(port, "0.0.0.0", (err) => {
  if (err) throw err;
  console.log("Twiggy listening on " + port);
});
