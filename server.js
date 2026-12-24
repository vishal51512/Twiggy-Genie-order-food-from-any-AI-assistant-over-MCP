import { transaction, databaseMode } from "./db.js";
import { modelProvider } from "./planner.js";
import { audioFormat, audioLimit, transcribeAudio } from "./voice.js";
import { fileURLToPath } from "node:url";
import {
  allowBrowserWrite,
  browserToken,
  createBrowserSession,
  installWebAuth,
  revokeBrowser,
} from "./web-auth.js";
import { rateLimit } from "express-rate-limit";
import { sharedLimit, maintainExpired } from "./limits.js";
import { cities, source } from "./catalogue.js";
import express from "express";
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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
  simulate,
  updateOrderPolicy,
} from "./commerce.js";
import { chat } from "./agent.js";
const app = express();
const port = Number(process.env.PORT || 3000);
app.disable("x-powered-by");
if (process.env.RENDER === "true" || process.env.VERCEL)
  app.set("trust proxy", 1);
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
          "SELECT u.* FROM twiggy_private.users u JOIN twiggy_private.sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?",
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
  page: (name) => {
    if (name === "preferences.html")
      return fileURLToPath(
        new URL("./views/preferences.html", import.meta.url),
      );
    if (name === "index.html")
      return fileURLToPath(new URL("./views/index.html", import.meta.url));
    return fileURLToPath(new URL("./views/auth.html", import.meta.url));
  },
  getUser,
});
app.use(express.static("public", { index: false }));
// Static literal paths let Vercel include these runtime assets in its function bundle.
app.get("/three.module.min.js", (_, res) =>
  res.sendFile(
    fileURLToPath(
      new URL(
        "./node_modules/three/build/three.module.min.js",
        import.meta.url,
      ),
    ),
  ),
);
app.get("/three.core.min.js", (_, res) =>
  res.sendFile(
    fileURLToPath(
      new URL("./node_modules/three/build/three.core.min.js", import.meta.url),
    ),
  ),
);
app.get("/icons.js", (_, res) =>
  res.sendFile(
    fileURLToPath(
      new URL("./node_modules/lucide/dist/umd/lucide.min.js", import.meta.url),
    ),
  ),
);
app.get("/sans.woff2", (_, res) =>
  res.sendFile(
    fileURLToPath(
      new URL(
        "./node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
        import.meta.url,
      ),
    ),
  ),
);
app.get("/italic.woff2", (_, res) =>
  res.sendFile(
    fileURLToPath(
      new URL(
        "./node_modules/@fontsource/fraunces/files/fraunces-latin-500-italic.woff2",
        import.meta.url,
      ),
    ),
  ),
);
const derive = async (password, salt) =>
  (await promisify(scrypt)(password, salt, 64)).toString("hex");
async function session(id, res) {
  const token = secret();
  await db
    .prepare(
      "INSERT INTO twiggy_private.sessions(token,user_id,expires) VALUES(?,?,?)",
    )
    .run(digest(token), id, Date.now() + 86400000);
  res.set("Cache-Control", "no-store").json({ token });
}
app.get("/api/config", (_, res) =>
  res.json({
    cities,
    source,
    model: Boolean(modelProvider()),
    modelProvider: modelProvider(),
    voiceTranscription: Boolean(process.env.GROQ_API_KEY),
    database: databaseMode,
  }),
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
app.use(
  "/api/eval/token",
  sharedLimit("eval-ip", (r) => r.ip, 300),
  sharedLimit("eval-global", () => "all", 600),
);
app.use(
  ["/api/signup", "/api/login", "/api/web/signup", "/api/web/login"],
  sharedLimit("login-ip", (r) => r.ip, 30),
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
    const issue = async (id) => {
      if (!web) return session(id, res);
      await createBrowserSession(req, res, id);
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
      const existing = await db
        .prepare("SELECT * FROM twiggy_private.users WHERE email=?")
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
    await db
      .prepare(
        "INSERT INTO twiggy_private.users(id,email,password,profile) VALUES(?,?,?,?)",
      )
      .run(
        id,
        email,
        password,
        JSON.stringify(
          profile.parse(web ? { ...webDefaults, ...req.body } : req.body),
        ),
      );
    if (process.env.VERCEL)
      await maintainExpired().catch(() =>
        console.warn("Twiggy maintenance failed"),
      );
    return issue(id);
  },
);
app.use(async (req, res, next) => {
  const bearer = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  )?.[1];
  // External MCP clients still require the documented bearer token.
  req.token = bearer || (/^\/mcp\/?$/i.test(req.path) ? "" : browserToken(req));
  req.user = await getUser(req.token);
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
function toolServer(userId) {
  const server = new McpServer({ name: "Twiggy", version: "1.0.0" });
  for (const [name, [description, input, outputSchema]] of Object.entries(
    specs,
  )) {
    server.registerTool(
      name,
      { description, inputSchema: z.strictObject(input), outputSchema },
      async (args) => {
        try {
          const data = await execute(userId, name, args);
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
  return server;
}
app.post(
  "/mcp",
  sharedLimit("mcp-user", (r) => r.user.id, 600),
  async (req, res) => {
    const server = toolServer(req.user.id);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  },
);
app.all("/mcp", (_, res) => res.sendStatus(405));
if (!process.env.VERCEL)
  setInterval(async () => {
    try {
      await db
        .prepare("DELETE FROM twiggy_private.sessions WHERE expires<=?")
        .run(Date.now());
      await db
        .prepare("DELETE FROM twiggy_private.invites WHERE expires<=?")
        .run(Date.now());
      await db
        .prepare("DELETE FROM twiggy_private.google_flows WHERE expires<=?")
        .run(Date.now());
      await db
        .prepare(
          "DELETE FROM twiggy_private.chat_state WHERE expires<=? AND busy_until<=?",
        )
        .run(Date.now(), Date.now());
    } catch {
      console.error("Twiggy maintenance failed");
    }
  }, 600000).unref();

async function acquireChat(id, sessionId) {
  const now = Date.now(),
    leaseId = secret();
  const row = await db
    .prepare(
      `
    INSERT INTO twiggy_private.chat_state AS prior(user_id,session_id,payload,expires,busy_until,lease_id)
    VALUES (?,?,'{}',?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET
      payload=CASE WHEN prior.session_id=excluded.session_id AND prior.expires>? THEN prior.payload ELSE '{}' END,
      session_id=excluded.session_id, expires=excluded.expires, busy_until=excluded.busy_until, lease_id=excluded.lease_id
    WHERE prior.busy_until<=?
    RETURNING payload`,
    )
    .get(id, sessionId, now + 1800000, now + 60000, leaseId, now, now);
  check(row, "Please wait for Genie");
  return { state: JSON.parse(row.payload), leaseId };
}
app.get("/api/profile", (req, res) =>
  res.json({ ...JSON.parse(req.user.profile), email: req.user.email }),
);
app.put("/api/profile", async (req, res) => {
  const p = profile.parse(req.body);
  await transaction(async () => {
    const active = await db
      .prepare(
        "SELECT busy_until FROM twiggy_private.chat_state WHERE user_id=? FOR UPDATE",
      )
      .get(req.user.id);
    check(
      !active || Number(active.busy_until) <= Date.now(),
      "Finish the current request first",
    );
    await db
      .prepare(
        "UPDATE twiggy_private.users SET profile=?,preferences_set=true,preview=NULL,cart='{}' WHERE id=?",
      )
      .run(JSON.stringify(p), req.user.id);
    await db
      .prepare("DELETE FROM twiggy_private.invites WHERE owner=?")
      .run(req.user.id);
    await db
      .prepare("DELETE FROM twiggy_private.chat_state WHERE user_id=?")
      .run(req.user.id);
  });
  res.json({ ...p, email: req.user.email });
});
app.post("/api/logout", async (req, res) => {
  await db
    .prepare("DELETE FROM twiggy_private.sessions WHERE token=?")
    .run(digest(req.token));
  if (browserToken(req) === req.token) await revokeBrowser(req, res);
  res.json({});
});
app.post("/api/group/:action", async (req, res) =>
  res.json(await group(req.user.id, req.params.action, req.body)),
);
app.post(
  "/api/tools/:name",
  sharedLimit("tool-user", (r) => r.user.id, 600),
  async (req, res) =>
    res.json(await execute(req.user.id, req.params.name, req.body)),
);
app.get("/api/orders", async (req, res) => {
  await simulate(req.user.id);
  return res.json(
    (
      await db
        .prepare(
          "SELECT * FROM twiggy_private.orders WHERE user_id=? ORDER BY placed DESC LIMIT 30",
        )
        .all(req.user.id)
    ).map((o) => ({
      ...JSON.parse(o.receipt),
      order_id: o.id,
      status: o.status,
    })),
  );
});
app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let previous = "",
    ticks = 0;
  let timer,
    closed = false;
  const deadline = setTimeout(() => res.end(), 23000);
  const poll = async () => {
    if (closed || res.destroyed || res.writableEnded) return;
    let delay = 4000;
    try {
      await simulate(req.user.id);
      const current = await db
        .prepare(
          "SELECT u.cart, o.id, o.status FROM twiggy_private.users u JOIN twiggy_private.sessions s ON s.user_id=u.id LEFT JOIN LATERAL (SELECT id,status FROM twiggy_private.orders WHERE user_id=u.id ORDER BY placed DESC,seq DESC LIMIT 1) o ON true WHERE s.token=? AND s.expires>?",
        )
        .get(digest(req.token), Date.now());
      if (!current) return res.end();
      if (
        ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(
          current.status,
        )
      )
        delay = 1000;
      const data = JSON.stringify({
        id: current.id,
        status: current.status,
        cartRevision: digest(current.cart),
      });
      if (data !== previous) {
        previous = data;
        res.write("data: " + data + "\n\n");
      } else if (++ticks % 15 === 0) res.write(": ping\n\n");
    } catch {
      res.end();
    } finally {
      if (!closed && !res.destroyed && !res.writableEnded)
        timer = setTimeout(poll, delay);
    }
  };
  res.on("close", () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(deadline);
  });
  poll();
});
const readAudio = express.raw({
  type: (req) => Boolean(audioFormat(req.get("Content-Type"))),
  limit: audioLimit,
  inflate: false,
});
app.post(
  "/api/voice/transcribe",
  sharedLimit("voice-user", (r) => r.user.id, 8),
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!browserToken(req) || req.get("Authorization")) {
      return res
        .status(401)
        .json({ error: "Open the Twiggy web chat to use voice." });
    }
    allowBrowserWrite(req, res, next);
  },
  rateLimit({
    windowMs: 60000,
    limit: 8,
    message: {
      error: "Too many voice recordings. Wait a minute or type instead.",
    },
    standardHeaders: true,
    legacyHeaders: false,
  }),
  (req, res, next) =>
    readAudio(req, res, (err) => {
      if (!err) return next();
      if (err.status === 413)
        return res
          .status(413)
          .json({ error: "Recording is too large. Try a shorter phrase." });
      return res.status(400).json({
        error: "Couldn’t read the audio recording. Please try again.",
      });
    }),
  async (req, res) => {
    const { status, body } = await transcribeAudio(
      req.body,
      req.get("Content-Type"),
      process.env.GROQ_API_KEY,
    );
    return res.status(status).json(body);
  },
);
app.post(
  "/api/chat",
  sharedLimit("chat-user", (r) => r.user.id, 120),
  sharedLimit("chat-ip", (r) => r.ip, 300),
  sharedLimit("chat-global", () => "all", 600),
  async (req, res) => {
    const started = performance.now();
    let toolCalls = 0,
      inputTokens = 0,
      outputTokens = 0,
      modelCalls = 0,
      modelFailures = 0,
      modelUnknownUsage = 0,
      failed = false;
    const message = z.string().trim().min(1).max(500).parse(req.body.message),
      id = req.user.id;
    const sessionId = digest(
      req.token + (req.get("X-Genie-Conversation") || ""),
    );
    const { state, leaseId } = await acquireChat(id, sessionId);
    res.set({
      "Content-Type": "application/x-ndjson",
      "X-Accel-Buffering": "no",
    });
    const emit = (data) => {
      if (data.tool) toolCalls++;
      if (data.usage) {
        modelCalls++;
        if (data.modelOutcome !== "schema_valid") modelFailures++;
        if (data.usage.input == null || data.usage.output == null)
          modelUnknownUsage++;
        else {
          inputTokens += data.usage.input;
          outputTokens += data.usage.output;
        }
      }
      if (data.error) failed = true;
      if (!res.destroyed) res.write(JSON.stringify(data) + "\n");
    };
    // Use the same MCP registrations as remote clients without a network
    // round-trip to this function. Only the authenticated user owns this pair.
    const client = new Client({ name: "Genie", version: "1.0.0" });
    try {
      const [local, remote] = InMemoryTransport.createLinkedPair();
      await toolServer(id).connect(remote);
      await client.connect(local);
      const call = async (name, args = {}) => {
        emit({ tool: name });
        const result = await client.callTool({ name, arguments: args });
        if (result.isError)
          throw Error(result.content[0]?.text || "Tool failed");
        return result.structuredContent;
      };
      const reply = await chat(
        message,
        state,
        call,
        emit,
        JSON.parse(req.user.profile),
        (patch, mode) => updateOrderPolicy(id, patch, mode),
      );
      for (const word of reply.match(/\S+\s*/g) || []) {
        emit({ text: word });
        if (!process.env.FAST && !process.env.VERCEL)
          await new Promise((r) => setTimeout(r, 19));
      }
    } catch (e) {
      state.pending = null;
      emit({ error: true, text: e.message.slice(0, 180) });
    } finally {
      await client
        .close()
        .catch(() => console.error("Could not close Genie client"));
      try {
        await db
          .prepare(
            "UPDATE twiggy_private.chat_state SET payload=?,busy_until=0,expires=? WHERE user_id=? AND lease_id=?",
          )
          .run(JSON.stringify(state), Date.now() + 1800000, id, leaseId);
      } catch {
        console.error("Twiggy could not save chat state");
      }
      if (process.env.VERCEL)
        console.info(
          JSON.stringify({
            event: "chat_complete",
            duration_ms: Math.round(performance.now() - started),
            toolCalls,
            modelCalls,
            modelFailures,
            modelUnknownUsage,
            inputTokens,
            outputTokens,
            failed,
          }),
        );
      res.end();
    }
  },
);
app.use((err, req, res, next) =>
  res.status(400).json({
    error:
      err.issues?.[0]?.message ||
      (/^[0-9A-Z]{5}$/.test(err.code || "")
        ? "Could not complete that request."
        : err.message.slice(0, 160)),
  }),
);
if (!process.env.VERCEL)
  app.listen(port, "0.0.0.0", (err) => {
    if (err) throw err;
    console.log("Twiggy listening on " + port);
  });

export default app;
