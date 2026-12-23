// Run against a Twiggy simulator only. Uses fresh guest accounts for all writes.
import assert from "node:assert/strict";
import { connect } from "./client.js";
const base = new URL(process.argv[2] || "http://127.0.0.1:3000");
if (
  base.protocol !== "https:" &&
  !["localhost", "127.0.0.1"].includes(base.hostname)
)
  throw Error("Use HTTPS for remote verification");
const config = await (await fetch(new URL("/api/config", base))).json();
assert.ok(
  ["synthetic", "imported", "organizer-db"].includes(config.source),
  "Unknown simulator catalogue",
);
const clients = [];
async function newClient(profile = {}) {
  const r = await fetch(new URL("/api/eval/token", base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanuts"],
      city: "Bengaluru",
      budget: 500,
      ...profile,
    }),
  });
  assert.equal(r.status, 200);
  const { token } = await r.json();
  const c = await connect(base, token);
  clients.push(c);
  return c;
}
async function call(client, name, args = {}, reject = false) {
  const r = await client.callTool({ name, arguments: args });
  assert.equal(!!r.isError, reject, name);
  return r.structuredContent;
}
try {
  const a = await newClient(),
    b = await newClient();
  const { tools } = await a.listTools();
  assert.equal(tools.length, 8);
  assert.ok(tools.every((t) => t.inputSchema && t.outputSchema));
  const { restaurants } = await call(a, "search_restaurants", {
    max_price: 299,
    max_eta: 30,
    min_spice: 3,
    veg: true,
  });
  const { dishes } = await call(a, "get_menu", {
    restaurant_id: restaurants[0].restaurant_id,
  });
  const d = dishes.find(
    (x) => x.veg && x.price < 300 && x.eta <= 30 && x.spice >= 3,
  );
  assert.ok(d && !d.allergens.includes("peanut"));
  const unrestricted = await newClient({
    diet: "nonveg",
    allergens: [],
    budget: 10000,
  });
  const all = (await call(unrestricted, "search_restaurants")).restaurants;
  const candidates = [];
  for (const r of all) {
    candidates.push(
      ...(
        await call(unrestricted, "get_menu", { restaurant_id: r.restaurant_id })
      ).dishes,
    );
    if (
      candidates.some((x) => !x.veg && x.price <= 500) &&
      candidates.some(
        (x) => x.veg && x.price <= 500 && x.allergens.includes("peanut"),
      )
    )
      break;
  }
  const meat = candidates.find((x) => !x.veg && x.price <= 500);
  const peanut = candidates.find(
    (x) => x.veg && x.price <= 500 && x.allergens.includes("peanut"),
  );
  assert.ok(
    meat && peanut,
    "Expected restricted test dishes in the local catalogue",
  );
  for (const blocked of [meat, peanut])
    await call(a, "add_to_cart", { dish_id: blocked.dish_id }, true);
  await call(a, "add_to_cart", { dish_id: d.dish_id });
  assert.equal((await call(b, "view_cart")).total, 0);
  await call(a, "place_order", {}, true);
  const { confirmation_id, total } = await call(a, "preview_order");
  assert.equal(total, d.price);
  await call(b, "place_order", { confirmation_id }, true);
  const { order_id } = await call(a, "place_order", { confirmation_id });
  assert.ok(order_id);
  await call(a, "place_order", { confirmation_id }, true);
  await call(b, "track_order", { order_id }, true);
  assert.ok((await call(a, "track_order", { order_id })).status);
  const result = await call(a, "cancel_order", { order_id });
  assert.equal(result.status, "CANCELLED");
  console.log(
    "Verified 8 MCP tools, profile enforcement, isolation, confirmation, replay protection and cancellation against",
    base.origin,
  );
} finally {
  await Promise.all(clients.map((c) => c.close()));
}
