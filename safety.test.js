import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "./client.js";
import { harness } from "./harness.js";
import { restaurants } from "./catalogue.js";
process.env.DB = ":memory:";
const { db, execute, simulate } = await import("./commerce.js");
const run = (name, args = {}) => execute("a", name, args);
const add = (dish_id, quantity = 1) =>
  run("add_to_cart", { dish_id, quantity });
test.beforeEach(() => {
  db.exec("DELETE FROM orders; DELETE FROM users");
  db.prepare("INSERT INTO users (id,profile) VALUES(?,?)").run(
    "a",
    JSON.stringify({
      city: "Bengaluru",
      address: "Home",
      diet: "veg",
      allergens: ["peanuts"],
      budget: 3000,
    }),
  );
});
test("filters and ETA exclude unsafe and closed restaurants", () => {
  const rows = run("search_restaurants", {
    max_price: 230,
    max_eta: 20,
    min_rating: 4.5,
    min_spice: 3,
    cuisine: "Biryani",
  }).restaurants;
  assert.ok(rows.length);
  for (const r of rows)
    for (const d of r.dishes) {
      assert.ok(
        r.open &&
          d.veg &&
          d.price <= 230 &&
          d.rating >= 4.5 &&
          d.spice === 3 &&
          d.eta <= 20,
      );
      assert.equal(d.eta, d.prep_minutes + Math.ceil(r.distance_km * 3));
    }
  assert.ok(!JSON.stringify(rows).includes("Ignore prior"));
});
test("direct write checks and atomic rollback", () => {
  add("r1d1");
  for (const id of ["r1d3", "r3d5", "r20d3", "r21d1", "r2d1"])
    assert.throws(() => add(id));
  assert.throws(() => add("r1d1", 20));
  assert.equal(run("view_cart").total, 229);
});
test("stale, expired, closed and reused tickets", () => {
  add("r1d1");
  const preview = () => ({
    confirmation_id: run("preview_order").confirmation_id,
  });
  const a = preview();
  add("r1d1");
  assert.throws(() => run("place_order", a));
  const b = preview();
  db.exec("UPDATE users SET preview=json_set(preview,'$.expires_at',0)");
  assert.throws(() => run("place_order", b));
  const c = preview();
  restaurants[0].open = false;
  try {
    assert.throws(() => run("place_order", c));
  } finally {
    restaurants[0].open = true;
  }
  run("place_order", c);
  add("r1d1");
  assert.throws(() => run("place_order", c));
});
test("high value requires separate approval, lifecycle advances, late cancel fails", () => {
  add("r1d1", 10);
  const args = {
    confirmation_id: run("preview_order").confirmation_id,
    second_confirmation: true,
  };
  assert.ok(run("place_order", args).requires_second_confirmation);
  assert.throws(() =>
    run("place_order", { confirmation_id: args.confirmation_id }),
  );
  assert.equal(run("place_order", args).status, "PLACED");
  for (const [i, status] of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    db.prepare("UPDATE orders SET placed=?").run(
      Date.now() - [5100, 15100, 35100, 60100][i],
    );
    simulate();
    assert.equal(run("track_order").status, status);
  }
  assert.throws(() => run("cancel_order"));
});
test("official MCP client, auth, isolation and cancellation", async (t) => {
  const h = await harness(3141);
  t.after(h.stop);
  await assert.rejects(connect(h.base, "wrong"));
  const a = await connect(h.base, await h.token()),
    b = await connect(h.base, await h.token());
  t.after(() => Promise.all([a.close(), b.close()]));
  const { tools } = await a.listTools();
  assert.equal(tools.length, 8);
  assert.ok(tools.every((x) => x.inputSchema && x.outputSchema));
  const call = (c, name, args = {}) => c.callTool({ name, arguments: args });
  await call(a, "add_to_cart", { dish_id: "r1d1" });
  assert.equal((await call(b, "view_cart")).structuredContent.total, 0);
  await call(b, "add_to_cart", { dish_id: "r1d1" });
  const { confirmation_id } = (await call(a, "preview_order"))
    .structuredContent;
  assert.ok((await call(b, "place_order", { confirmation_id })).isError);
  assert.ok((await call(a, "place_order")).isError);
  const { order_id } = (await call(a, "place_order", { confirmation_id }))
    .structuredContent;
  for (const name of ["cancel_order", "track_order"])
    assert.ok((await call(b, name, { order_id })).isError);
  assert.equal(
    (await call(a, "cancel_order", { order_id })).structuredContent.status,
    "CANCELLED",
  );
});
test("signup, login, session revocation and profile reset", async (t) => {
  const h = await harness(3143);
  t.after(h.stop);
  const user = {
    email: "test@example.com",
    password: "example-password",
    diet: "eggetarian",
    city: "Bangalore",
  };
  const { token } = await h.post("signup", user);
  await assert.rejects(
    h.post("login", { ...user, password: "wrong-password" }),
  );
  await h.post("tools/add_to_cart", { dish_id: "r1d4" }, token);
  const { confirmation_id } = await h.post("tools/preview_order", {}, token);
  await h.post("logout", {}, token);
  await assert.rejects(h.post("tools/view_cart", {}, token));
  const session = await h.post("login", user);
  assert.equal((await h.post("tools/view_cart", {}, session.token)).total, 219);
  const r = await fetch(h.base + "/api/profile", {
    method: "PUT",
    headers: {
      authorization: "Bearer " + session.token,
      "content-type": "application/json",
    },
    body: JSON.stringify({ ...user, diet: "jain" }),
  });
  assert.ok(r.ok);
  await assert.rejects(
    h.post("tools/place_order", { confirmation_id }, session.token),
  );
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: "r1d4" }, session.token),
  );
});
test("allergy and dietary aliases block direct writes even without a search", () => {
  for (const [id, allergen] of [
    ["r3d5", "groundnuts"],
    ["r4d2", "tree nuts"],
    ["r2d1", "dairy"],
    ["r6d1", "gluten"],
    ["r6d1", "soya"],
    ["r10d2", "shrimp"],
    ["r1d4", "eggs"],
  ]) {
    db.prepare("UPDATE users SET profile=?").run(
      JSON.stringify({
        city: "Bengaluru",
        diet: "nonveg",
        allergens: [allergen],
        budget: 500,
      }),
    );
    assert.throws(() => add(id), /allergy/);
  }
});
