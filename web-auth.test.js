import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "./harness.js";
import { connect } from "./client.js";
const post = (base, path, body = {}, headers = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    redirect: "manual",
  });
const get = (base, path, cookie) =>
  fetch(base + path, {
    redirect: "manual",
    headers: cookie ? { cookie } : {},
  });
const cookie = (r) => r.headers.get("set-cookie").split(";")[0];
test("First sign-in asks for preferences; returning users skip setup; logout revokes the session", async (t) => {
  const h = await harness(3154, {
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
  });
  t.after(h.stop);
  for (const path of ["/", "/app", "/index.html", "/preferences"]) {
    const r = await get(h.base, path);
    assert.equal(r.headers.get("location"), "/login");
  }
  for (const path of ["/login", "/signup"])
    assert.match(await (await get(h.base, path)).text(), /auth-form/);
  assert.deepEqual(await (await get(h.base, "/api/web/options")).json(), {
    google: false,
  });
  const creds = { email: "web@example.test", password: "temporary-test-pass" };
  const signup = await post(h.base, "/api/web/signup", creds);
  assert.equal(signup.status, 200);
  assert.deepEqual(await signup.json(), {});
  assert.match(signup.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(signup.headers.get("set-cookie"), /SameSite=Lax/i);
  const original = cookie(signup);
  assert.equal(
    (await get(h.base, "/app", original)).headers.get("location"),
    "/preferences",
  );
  assert.equal(
    (await get(h.base, "/login", original)).headers.get("location"),
    "/preferences",
  );
  assert.match(
    await (await get(h.base, "/preferences", original)).text(),
    /preferences-form/,
  );
  const chosen = {
    city: "Pune",
    diet: "jain",
    budget: 700,
    address: "Demo area",
    allergens: ["peanuts", "sesame"],
  };
  const saved = await fetch(h.base + "/api/profile", {
    method: "PUT",
    headers: { cookie: original, "content-type": "application/json" },
    body: JSON.stringify(chosen),
  });
  assert.equal(saved.status, 200);
  assert.equal((await get(h.base, "/app", original)).status, 200);
  assert.equal(
    (await get(h.base, "/preferences", original)).headers.get("location"),
    "/app",
  );
  assert.equal(
    (await (await get(h.base, "/api/profile", original)).json()).email,
    creds.email,
  );
  assert.equal(
    (
      await post(h.base, "/api/web/login", {
        ...creds,
        password: "wrong-password",
      })
    ).status,
    400,
  );
  const login = await post(h.base, "/api/web/login", creds, {
    cookie: original,
  });
  assert.equal(login.status, 200);
  const fresh = cookie(login);
  assert.notEqual(fresh, original);
  assert.equal((await get(h.base, "/app", fresh)).status, 200);
  const persisted = await (await get(h.base, "/api/profile", fresh)).json();
  assert.deepEqual(persisted, { ...chosen, email: creds.email });
  assert.equal((await get(h.base, "/api/profile", original)).status, 401);
  assert.equal(
    (await post(h.base, "/api/logout", {}, { cookie: fresh })).status,
    200,
  );
  assert.equal((await get(h.base, "/api/profile", fresh)).status, 401);
  assert.equal(
    (await get(h.base, "/app", fresh)).headers.get("location"),
    "/login",
  );
});
test("explicit browser guest and existing MCP evaluator stay independent", async (t) => {
  const h = await harness(3155);
  t.after(h.stop);
  const guest = await post(h.base, "/api/web/guest");
  assert.equal(guest.status, 200);
  assert.equal((await get(h.base, "/app", cookie(guest))).status, 200);
  assert.equal(
    (await get(h.base, "/preferences", cookie(guest))).headers.get("location"),
    "/app",
  );
  assert.equal(
    (await (await get(h.base, "/api/profile", cookie(guest))).json()).email,
    null,
  );
  const token = await h.token();
  const mcp = await connect(h.base, token);
  t.after(() => mcp.close());
  assert.equal((await mcp.listTools()).tools.length, 8);
});
test("Google sign-in builds a PKCE and nonce-bound request and rejects mismatched state", async (t) => {
  const base = "http://127.0.0.1:3156";
  const h = await harness(3156, {
    GOOGLE_CLIENT_ID: "test-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "fake-test-secret",
    TWIGGY_PUBLIC_ORIGIN: base,
  });
  t.after(h.stop);
  assert.deepEqual(await (await get(base, "/api/web/options")).json(), {
    google: true,
  });
  const start = await get(base, "/auth/google");
  assert.equal(start.status, 302);
  const url = new URL(start.headers.get("location"));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.match(url.searchParams.get("nonce"), /^[a-f0-9]{64}$/);
  assert.equal(
    url.searchParams.get("redirect_uri"),
    base + "/auth/google/callback",
  );
  const stateCookie = cookie(start);
  assert.ok(stateCookie.endsWith(url.searchParams.get("state")));
  const rejected = await get(
    base,
    "/auth/google/callback?state=wrong&code=dummy",
    stateCookie,
  );
  assert.match(rejected.headers.get("location"), /google_failed/);
});
