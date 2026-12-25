import assert from "node:assert/strict";
import test from "node:test";
import { chat } from "./agent.js";
import { harness } from "./harness.js";

test("customer refinement retains price/ETA, changes cuisine and excludes previous restaurants", async () => {
  const state = {},
    events = [],
    calls = [];
  const dish = (id, restaurant_id, name, price, eta, spice = 3) => ({
    dish_id: id,
    restaurant_id,
    name,
    price,
    eta,
    spice,
    veg: true,
    egg: false,
    jain: false,
    allergens: [],
    rating: 4.5,
    prep_minutes: 10,
  });
  const candidates = [
    {
      restaurant_id: "a",
      name: "First cafe",
      cuisine: "Street Food",
      open: true,
      dishes: [dish("d1", "a", "Dabeli", 115, 20)],
    },
    {
      restaurant_id: "b",
      name: "South kitchen",
      cuisine: "South Indian",
      open: true,
      dishes: [
        dish("d2", "b", "Spicy dosa", 175, 24),
        dish("d3", "b", "Expensive idli", 343, 24),
        dish("d4", "b", "Slow dosa", 150, 50),
      ],
    },
  ];
  const call = async (name, args = {}) => {
    calls.push({ name, args });
    if (name === "view_cart") return { items: [], total: 0 };
    assert.equal(name, "search_restaurants");
    return {
      restaurants: (args.query ? candidates : candidates.slice(0, 1)).map(
        (r) => ({
          ...r,
          dishes: r.dishes.filter(
            (d) =>
              d.price <= (args.max_price ?? Infinity) &&
              d.eta <= (args.max_eta ?? Infinity) &&
              (!args.query ||
                (r.cuisine + " " + d.name).toLowerCase().includes(args.query)),
          ),
        }),
      ),
    };
  };
  const profile = {
    city: "Bengaluru",
    budget: 500,
    diet: "veg",
    allergens: [],
  };
  const run = (message) =>
    chat(message, state, call, (e) => events.push(e), profile);
  await run(
    "I’m hungry. Something spicy but not too heavy, vegetarian, under ₹250 and delivered within 30 minutes.",
  );
  const previous = state.discovery.choices.map((d) => d.restaurant_id);
  assert.equal(state.discovery.filters.max_price, 249);
  assert.equal(state.discovery.filters.max_eta, 30);
  assert(previous.length > 0);
  await run(
    "Can you find something similar from a different restaurant? I prefer South Indian food.",
  );
  const lookup = calls
    .filter((c) => c.name === "search_restaurants")
    .at(-1).args;
  assert.equal(lookup.max_price, 249);
  assert.equal(lookup.max_eta, 30);
  assert.equal(lookup.query, "south indian");
  assert(state.discovery.choices.length);
  assert(
    state.discovery.choices.every(
      (d) => d.restaurant_id === "b" && d.price < 250 && d.eta <= 30,
    ),
  );
  await run(
    "Keep my original ₹250 budget and 30-minute delivery. Show South Indian vegetarian options.",
  );
  assert.equal(
    calls.filter((c) => c.name === "search_restaurants").at(-1).args.max_eta,
    30,
  );
  assert.equal(
    calls.filter((c) => c.name === "search_restaurants").at(-1).args.max_price,
    250,
  );
  assert(!events.some((e) => e.preview || e.order));

  await run("Something sweet but light");
  assert.equal(
    state.discovery.filters.max_eta,
    undefined,
    "Independent craving must not inherit old ETA",
  );
});

test("customer UI add commands leave checkout unconfirmed; review remains explicit", async () => {
  const h = await harness(3199);
  try {
    const token = await h.token({ budget: 500 });
    const send = (m) => h.post("chat", { message: m }, token);
    const res = await send("Recommend restaurants");
    const r = res.find((e) => e.restaurants).restaurants[0];
    const menu = (await send("Show menu " + r.restaurant_id)).find(
      (e) => e.restaurantMenu,
    ).restaurantMenu;
    const d = menu.dishes[0];
    const ev = await send("Add dish to basket " + d.dish_id);
    assert(!ev.some((e) => e.preview || e.order));
    assert.equal((await h.post("tools/view_cart", {}, token)).total, d.price);
    const premature = await send("yes");
    assert(!premature.some((e) => e.order || e.tool === "place_order"));
    const review = await send("preview");
    assert.equal(review.find((e) => e.preview).preview.total, d.price);
  } finally {
    h.stop();
  }
});
