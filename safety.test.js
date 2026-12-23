import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "./client.js";
import { harness } from "./harness.js";
import { restaurants } from "./catalogue.js";
process.env.DB = ":memory:";
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.VERCEL;
const { db, execute, simulate } = await import("./commerce.js");
const { databaseMode } = await import("./db.js");
assert.equal(
  databaseMode,
  "local-postgres",
  "Tests require an isolated database",
);
const run = (name, args = {}) => execute("a", name, args);
const add = (dish_id, quantity = 1) =>
  run("add_to_cart", { dish_id, quantity });
test.beforeEach(async () => {
  await db.prepare("DELETE FROM twiggy_private.users WHERE id=?").run("a");
  await db
    .prepare("INSERT INTO twiggy_private.users (id,profile) VALUES(?,?)")
    .run(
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
test("filters and ETA exclude unsafe and closed restaurants", async () => {
  const rows = (
    await run("search_restaurants", {
      max_price: 230,
      max_eta: 20,
      min_rating: 4.5,
      min_spice: 3,
      cuisine: "Biryani",
    })
  ).restaurants;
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
test("direct write checks and atomic rollback", async () => {
  await add("r1d1");
  for (const id of ["r1d3", "r3d5", "r20d3", "r21d1", "r2d1"])
    await assert.rejects(() => add(id));
  await assert.rejects(() => add("r1d1", 20));
  assert.equal((await run("view_cart")).total, 229);
});
test("stale, expired, closed and reused tickets", async () => {
  await add("r1d1");
  const preview = async () => ({
    confirmation_id: (await run("preview_order")).confirmation_id,
  });
  const a = await preview();
  await add("r1d1");
  await assert.rejects(() => run("place_order", a));
  const b = await preview();
  await db.exec(
    `UPDATE twiggy_private.users SET preview=(preview::jsonb || '{"expires_at":0}'::jsonb)::text`,
  );
  await assert.rejects(() => run("place_order", b));
  const c = await preview();
  restaurants[0].open = false;
  try {
    await assert.rejects(() => run("place_order", c));
  } finally {
    restaurants[0].open = true;
  }
  await run("place_order", c);
  await add("r1d1");
  await assert.rejects(() => run("place_order", c));
});
test("high value requires separate approval, lifecycle advances, late cancel fails", async () => {
  await add("r1d1", 10);
  const args = {
    confirmation_id: (await run("preview_order")).confirmation_id,
    second_confirmation: true,
  };
  assert.ok((await run("place_order", args)).requires_second_confirmation);
  await assert.rejects(() =>
    run("place_order", { confirmation_id: args.confirmation_id }),
  );
  assert.equal((await run("place_order", args)).status, "PLACED");
  for (const [i, status] of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    await db
      .prepare("UPDATE twiggy_private.orders SET placed=?")
      .run(Date.now() - [5100, 15100, 35100, 60100][i]);
    await simulate();
    assert.equal((await run("track_order")).status, status);
  }
  await assert.rejects(() => run("cancel_order"));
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
test("allergy and dietary aliases block direct writes even without a search", async () => {
  for (const [id, allergen] of [
    ["r3d5", "groundnuts"],
    ["r4d2", "tree nuts"],
    ["r2d1", "dairy"],
    ["r6d1", "gluten"],
    ["r6d1", "soya"],
    ["r10d2", "shrimp"],
    ["r1d4", "eggs"],
  ]) {
    await db.prepare("UPDATE twiggy_private.users SET profile=?").run(
      JSON.stringify({
        city: "Bengaluru",
        diet: "nonveg",
        allergens: [allergen],
        budget: 500,
      }),
    );
    await assert.rejects(() => add(id), /allergy/);
  }
});
test("price changes invalidate approval even without a cart edit", async () => {
  await add("r1d1");
  const { confirmation_id } = await run("preview_order");
  const dish = restaurants[0].dishes[0];
  dish.price++;
  try {
    await assert.rejects(
      () => run("place_order", { confirmation_id }),
      /expired/,
    );
  } finally {
    dish.price--;
  }
});
test("conflicting multi-item changes do not partially update carts", async () => {
  await assert.rejects(
    () =>
      run("add_to_cart", {
        dish_id: "r1d1",
        additional: [{ dish_id: "r1d3", quantity: 1 }],
      }),
    /Diet/,
  );
  assert.deepEqual((await run("view_cart")).items, []);
});
test("a limited group link intersects preferences and closes on checkout", async (t) => {
  const h = await harness(3144);
  t.after(h.stop);
  const host = await h.token({ budget: 500 }),
    guest = await h.token({ allergens: ["dairy"], diet: "nonveg" });
  await h.post("tools/add_to_cart", { dish_id: "r1d1" }, host);
  const preview = await h.post("tools/preview_order", {}, host);
  const { key } = await h.post("group/create", {}, host);
  const menu = await h.post("group/menu", { key }, guest);
  assert.ok(
    menu.dishes.length > 0 &&
      menu.dishes.every((d) => d.veg && !d.allergens.includes("milk")),
  );
  assert.ok(!("address" in menu));
  for (const dish_id of ["r1d2", "r1d3", "r2d1"])
    await assert.rejects(h.post("group/add", { key, dish_id }, guest));
  await h.post("group/add", { key, dish_id: "r1d1" }, guest);
  assert.equal((await h.post("tools/view_cart", {}, guest)).total, 0);
  assert.equal((await h.post("tools/view_cart", {}, host)).total, 458);
  await assert.rejects(h.post("group/add", { key, dish_id: "r1d1" }, guest));
  await assert.rejects(
    h.post(
      "tools/place_order",
      { confirmation_id: preview.confirmation_id },
      host,
    ),
  );
  const { confirmation_id } = await h.post("tools/preview_order", {}, host);
  const result = await Promise.allSettled(
    [1, 2].map(() => h.post("tools/place_order", { confirmation_id }, host)),
  );
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(h.post("group/menu", { key }, guest));
});
test("chat supports browsing, selection, repeat orders and explicit consent", async (t) => {
  const h = await harness(3145);
  t.after(h.stop);
  const token = await h.token();
  const send = (message) => h.post("chat", { message }, token);
  const options = (await send("show me pizza under ₹250")).find(
    (e) => e.options,
  ).options;
  assert.ok(options.length >= 2);
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
  const preview = (await send("the second one")).find((e) => e.preview).preview;
  assert.equal(preview.items[0].dish_id, options[1].dish_id);
  for (const msg of ["yes but actually wait", "yes"])
    assert.ok(!(await send(msg)).some((e) => e.order));
  await send("preview");
  assert.ok((await send("yes")).some((e) => e.order));
  const repeat = (await send("my usual")).find((e) => e.preview).preview;
  assert.deepEqual(repeat.items, preview.items);
  await send("clear cart");
  const pair = (await send("dosa and coffee")).find((e) => e.preview).preview;
  assert.equal(pair.items.length, 2);
});
test("order stream publishes lifecycle changes with per-user authentication", async (t) => {
  const h = await harness(3146);
  t.after(h.stop);
  const token = await h.token();
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(h.base + "/api/events", {
    headers: { authorization: "Bearer " + token },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
  });
  assert.equal(response.status, 200);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  await h.post("tools/add_to_cart", { dish_id: "r1d1" }, token);
  const { confirmation_id } = await h.post("tools/preview_order", {}, token);
  const { order_id } = await h.post(
    "tools/place_order",
    { confirmation_id },
    token,
  );
  let output = "";
  while (!output.includes("ACCEPTED")) {
    const { done, value } = await reader.read();
    assert.equal(done, false);
    output += value;
  }
  assert.ok(output.includes("PLACED") && output.includes(order_id));
});
test("a preview in another browser tab cannot authorize an unseen order", async (t) => {
  const h = await harness(3147);
  t.after(h.stop);
  const token = await h.token();
  await h.post("chat", { message: "dosa" }, token);
  const res = await fetch(h.base + "/api/chat", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      "X-Genie-Conversation": "another-tab",
    },
    body: JSON.stringify({ message: "yes" }),
  });
  assert.doesNotMatch(await res.text(), /place_order/);
  assert.equal((await h.post("tools/view_cart", {}, token)).items.length, 1);
});
test("clarification retains the intended edit and restaurant selection", async (t) => {
  const h = await harness(3148);
  t.after(h.stop);
  const token = await h.token();
  const chat = (message) => h.post("chat", { message }, token);
  const pair = (await chat("dosa and coffee from Filter Coffee House")).find(
    (e) => e.preview,
  ).preview;
  assert.equal(pair.restaurant, "Filter Coffee House");
  const answer = (await chat("make it two")).map((e) => e.text || "").join("");
  assert.equal(answer.match(/\?/g).length, 1);
  const edited = (await chat("coffee")).find((e) => e.preview).preview;
  assert.equal(edited.items.find((d) => d.name.includes("Coffee")).quantity, 2);
});
test("Hinglish quantities, spice, budget and exclusions survive normalization", async (t) => {
  const h = await harness(3149);
  t.after(h.stop);
  const token = await h.token({ diet: "nonveg" });
  const chat = (message) => h.post("chat", { message }, token);
  const result = await chat(
    "do teekhe biryani 500 rupaye ke andar, peanuts nahi, chicken nahi",
  );
  const cart = result.find((e) => e.preview).preview;
  assert.ok(
    cart.total <= 500 &&
      cart.items[0].veg &&
      cart.items[0].spice === 3 &&
      cart.items[0].quantity === 2,
  );
  assert.ok(!cart.items[0].allergens.includes("peanut"));
  await chat("clear cart");
  assert.ok(!(await chat("do teekhe dosa under ₹250")).some((e) => e.preview));
});

test("a sweet craving returns grounded choices without cart writes and accepts a refinement", async (t) => {
  const h = await harness(3157);
  t.after(h.stop);
  const token = await h.token({ budget: 220, allergens: ["peanuts"] });
  const send = (message) => h.post("chat", { message }, token);
  const first = await send("Something sweet but light under ₹200");
  const options = first.find((e) => e.options)?.options ?? [];
  assert.equal(options[0]?.name, "Fruit Bowl");
  assert.ok(
    options.length <= 3 && options.every((e) => e.price < 200 && e.reason),
  );
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
  const second = await send("make it creamy");
  assert.match(
    second.find((e) => e.options)?.options[0]?.name ?? "",
    /Ice Cream/,
  );
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
  const refusal = await send("yes");
  assert.ok(refusal.every((e) => !e.order));
  await send("Something sweet but less sweet");
  const fruity = await send("first");
  assert.ok(fruity.some((e) => e.preview));
  assert.ok(fruity.every((e) => !e.order));
});
test("craving recommendations enforce diet, saved allergens, and remaining budget", async (t) => {
  const h = await harness(3158);
  t.after(h.stop);
  const token = await h.token({
    diet: "jain",
    budget: 155,
    allergens: ["dairy", "tree nuts"],
  });
  const first = await h.post(
    "chat",
    { message: "Kuch meetha but light" },
    token,
  );
  assert.deepEqual(
    first.find((e) => e.options)?.options.map((x) => x.name),
    ["Fruit Bowl"],
  );
  assert.equal((await h.post("tools/view_cart", {}, token)).items.length, 0);
  const tooCheap = await h.post(
    "chat",
    { message: "Something sweet under ₹90" },
    token,
  );
  assert.ok(!tooCheap.some((e) => e.options || e.order));
  const sugar = await h.post(
    "chat",
    { message: "Something sweet but sugar-free" },
    token,
  );
  assert.match(
    sugar.map((e) => e.text ?? "").join(""),
    /doesn’t list verified sugar/,
  );
});

test("compound cravings preserve both flavors without changing the cart", async (t) => {
  const h = await harness(3159);
  t.after(h.stop);
  const token = await h.token({
    budget: 200,
    diet: "veg",
    allergens: ["peanuts"],
  });
  const send = (message) => h.post("chat", { message }, token);
  const txt = (e) => e.map((line) => line.text || "").join("");
  const options = (e) => e.find((line) => line.options)?.options ?? [];

  const mixed = await send("some thing like sweet and spice");
  assert.match(txt(mixed), /separate picks, not a meal combo/);
  assert.deepEqual(
    options(mixed).map((dish) => dish.reason),
    ["sweet", "spicy"],
  );
  assert.ok(
    options(mixed).every(
      (dish) =>
        dish.price <= 200 && dish.veg && !dish.allergens.includes("peanut"),
    ),
  );

  const ambiguous = await send("meit and sweet");
  assert.match(txt(ambiguous), /meat and sweet, or something mild and sweet/);
  assert.deepEqual(options(ambiguous), []);

  const both = await send("creamy and fruity");
  assert.match(txt(both), /match both parts/);
  assert.deepEqual(
    options(both).map((dish) => [dish.name, dish.reason]),
    [["Mango Ice Cream", "fruit flavor + creamy"]],
  );

  const followup = await send("Can you make it more fruity?");
  assert.equal(options(followup)[0]?.name, "Fruit Bowl");
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);

  const onlyPartial = await send("creamy and fruity without dairy");
  assert.match(txt(onlyPartial), /couldn’t find one dish that matches both/);
  assert.deepEqual(
    options(onlyPartial).map((dish) => dish.name),
    ["Fruit Bowl"],
  );

  const low = await send("sweet and spicy under ₹20");
  assert.match(txt(low), /within your budget or dietary limits/);
  assert.deepEqual(options(low), []);
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
});

test("chat respects meat-free wording, plural quantities and joint restaurant availability", async (t) => {
  const h = await harness(3172);
  t.after(h.stop);
  const ask = async (message) => {
    const token = await h.token({ diet: "nonveg", budget: 1000 });
    const events = await h.post("chat", { message }, token);
    assert.ok(!events.some((event) => event.error || event.order));
    const cart = await h.post("tools/view_cart", {}, token);
    if (cart.items.length)
      assert.deepEqual(
        events.find((event) => event.preview)?.preview.items,
        cart.items,
      );
    return cart;
  };
  for (const constraint of ["meat-free", "without meat", "no non-veg"]) {
    const cart = await ask("order chicken biryani " + constraint);
    assert.equal(cart.items.length, 0, constraint);
  }
  const coffees = await ask("two coffees");
  assert.match(coffees.items[0]?.name ?? "", /coffee/i);
  assert.equal(coffees.items[0].quantity, 2);

  const meal = await ask("get me paneer and naan under ₹350");
  assert.equal(meal.items.length, 2);
  assert.match(meal.items[0].name, /paneer/i);
  assert.match(meal.items[1].name, /naan/i);
  assert.equal(meal.items[0].restaurant_id, meal.items[1].restaurant_id);
  assert.ok(meal.total < 350);
  assert.equal((await ask("paneer and naan under ₹240")).total, 230);
  assert.equal((await ask("paneer and naan under ₹230")).items.length, 0);
});

test("a new allergy blocks quantity changes before the cart is written", async (t) => {
  const h = await harness(3174);
  t.after(h.stop);
  const token = await h.token();
  const send = (message) => h.post("chat", { message }, token);
  await send("coffee");
  const result = await send("make it two, no dairy");
  assert.ok(
    !result.some((e) => e.tool === "add_to_cart" || e.preview || e.error),
  );
  assert.ok(!(await send("yes")).some((e) => e.order));
  assert.equal(
    (await h.post("tools/view_cart", {}, token)).items[0].quantity,
    1,
  );
});

test("restaurant discovery, selection, menu and explicit add stay grounded", async (t) => {
  const h = await harness(3181);
  t.after(h.stop);
  const token = await h.token({ budget: 500, allergens: ["peanut"] });
  const send = (message) => h.post("chat", { message }, token);
  const found = await send("Recommend restaurants under ₹500");
  const restaurants = found.find((e) => e.restaurants)?.restaurants;
  assert.ok(restaurants?.length >= 2);
  assert.ok(restaurants.every((r) => r.dishes.every((d) => d.price < 500)));
  assert.ok(!found.some((e) => e.preview || e.order || e.error));
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
  const selected = await send("Show menu " + restaurants[0].restaurant_id);
  const menu = selected.find((e) => e.restaurantMenu)?.restaurantMenu;
  assert.equal(menu.restaurant_id, restaurants[0].restaurant_id);
  assert.ok(
    menu.dishes.length &&
      menu.dishes.every(
        (d) => d.veg && d.price < 500 && !d.allergens.includes("peanut"),
      ),
  );
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
  const dish = menu.dishes[0];
  const picked = await send("Add dish " + dish.dish_id);
  assert.equal(
    picked.find((e) => e.preview)?.preview.items[0].dish_id,
    dish.dish_id,
  );
  assert.ok(!picked.some((e) => e.order || e.error));
  const menuAgain = await send("Show menu");
  assert.equal(
    menuAgain.find((e) => e.restaurantMenu)?.restaurantMenu.restaurant_id,
    menu.restaurant_id,
  );
  const mismatch = await send("Show menu " + restaurants[1].restaurant_id);
  assert.equal(
    mismatch.find((e) => e.restaurantMenu)?.restaurantMenu.restaurant_id,
    restaurants[1].restaurant_id,
  );
  assert.ok(!mismatch.some((e) => e.order || e.error || e.preview));
  const otherDish = mismatch.find((e) => e.restaurantMenu).restaurantMenu
    .dishes[0];
  const blocked = await send("Add dish " + otherDish.dish_id);
  assert.ok(
    !blocked.some((e) => e.tool === "add_to_cart" || e.preview || e.order),
  );
  assert.equal(
    (await h.post("tools/view_cart", {}, token)).items[0].dish_id,
    dish.dish_id,
  );
});

test("restaurant ordinal opens menu without ordering, unknown IDs cannot add", async (t) => {
  const h = await harness(3182);
  t.after(h.stop);
  const token = await h.token({ budget: 500 });
  const send = (message) => h.post("chat", { message }, token);
  const found = await send("Find restaurants");
  const list = found.find((e) => e.restaurants)?.restaurants;
  assert.ok(list?.length >= 2);
  const selected = await send("second");
  assert.equal(
    selected.find((e) => e.restaurantMenu)?.restaurantMenu.restaurant_id,
    list[1].restaurant_id,
  );
  const result = await send("Add dish invalid");
  assert.ok(!result.some((e) => e.preview || e.order));
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);
});

test("chat restrictions, incomplete requests and declined limits block unsafe previews", async (t) => {
  const h = await harness(3188);
  t.after(h.stop);
  for (const turns of [
    ["order peanut salad, I can’t have peanuts"],
    ["I cannot have dairy", "order butter chicken"],
    ["order paneer tikka, lactose intolerant"],
    ["order chicken biryani, I do not eat meat"],
    ["order dosa and lemonade"],
    ["order mutton biryani"],
  ]) {
    const token = await h.token({ diet: "nonveg" });
    for (const message of turns) {
      const events = await h.post("chat", { message }, token);
      assert(
        !events.some(
          (e) => e.error || e.preview || e.order || e.tool === "add_to_cart",
        ),
        message,
      );
    }
  }
  const token = await h.token({ budget: 5000 });
  const ask = (message) => h.post("chat", { message }, token);
  const first = (await ask("ten dosas")).find((e) => e.preview).preview;
  assert.equal(first.items[0].quantity, 10);
  await ask("make it two under ₹10");
  assert(!(await ask("preview")).some((e) => e.preview));
  assert(!(await ask("yes")).some((e) => e.order));
});

test("new cravings with a nonempty cart use independent discovery limits", async (t) => {
  const h = await harness(3152);
  t.after(h.stop);
  const token = await h.token({ budget: 1000, allergens: ["peanut"] });
  const send = (message) => h.post("chat", { message }, token);
  const cart = () => h.post("tools/view_cart", {}, token);
  await h.post("tools/add_to_cart", { dish_id: "r1d1" }, token);
  const original = await cart();
  assert.equal(original.total, 229);
  assert.ok((await send("preview")).some((e) => e.preview));
  const spicy = (await send("Something spicy under ₹200")).find(
    (e) => e.options,
  )?.options;
  assert.ok(spicy?.length);
  assert.ok(
    spicy.every(
      (d) =>
        d.price < 200 &&
        d.spice >= 3 &&
        d.veg &&
        !d.allergens.includes("peanut"),
    ),
  );
  assert.deepEqual(await cart(), original);
  const quick = (await send("Quick meal within 20 minutes")).find(
    (e) => e.options,
  )?.options;
  assert.ok(quick?.length);
  assert.ok(quick.every((d) => d.eta <= 20));
  const sweet = (await send("Something sweet but light")).find(
    (e) => e.options,
  )?.options;
  assert.ok(sweet?.length && sweet.every((d) => d.restaurant_id !== "r1"));
  assert.ok(
    sweet.every(
      (d) => d.spice === 0 && d.veg && !d.allergens.includes("peanut"),
    ),
  );
  assert.deepEqual(await cart(), original);
  const attempt = await send("choose suggestion " + sweet[0].dish_id);
  assert.match(
    attempt.map((e) => e.text || "").join(""),
    /clear your cart first/i,
  );
  assert.ok(!attempt.some((e) => e.tool === "add_to_cart" || e.preview));
  assert.deepEqual(await cart(), original);
  assert.ok(
    !(await send("yes")).some((e) => e.order || e.tool === "place_order"),
  );
  assert.ok((await send("preview")).some((e) => e.preview));
});

test("independent discovery and shared safety policy across chat and tools", async (t) => {
  const h = await harness(3195);
  t.after(h.stop);
  const token = await h.token({ budget: 1000 });
  const send = (message) => h.post("chat", { message }, token);
  const cart = () => h.post("tools/view_cart", {}, token);
  const opts = (e) => e.find((x) => x.options)?.options;
  assert.ok(
    opts(await send("Something spicy under ₹200")).every(
      (d) => d.price < 200 && d.spice >= 3,
    ),
  );
  assert.ok(
    opts(await send("Something sweet but light")).every((d) => d.spice === 0),
  );
  assert.ok(opts(await send("Something not spicy")).every((d) => d.spice <= 1));
  const quick = await send("Quick meal within 20 minutes");
  assert.ok(opts(quick).every((d) => d.eta <= 20));
  assert.ok(!quick.some((e) => e.preview || e.tool === "add_to_cart"));
  assert.equal((await cart()).total, 0);
  await send("I am allergic to peanuts");
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: "r3d5" }, token),
    /allergy/i,
  );
  await send("new chat");
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: "r3d5" }, token),
    /allergy/i,
  );
  const ordered = await send("order dosa under ₹150");
  assert.ok(ordered.some((e) => e.preview));
  const d = (await cart()).items[0];
  await assert.rejects(
    h.post(
      "tools/add_to_cart",
      { dish_id: d.dish_id, quantity: 3, mode: "set" },
      token,
    ),
    /budget/i,
  );
  assert.equal((await cart()).items[0].quantity, 1);
  await send("new chat");
  await assert.rejects(
    h.post(
      "tools/add_to_cart",
      { dish_id: d.dish_id, quantity: 3, mode: "set" },
      token,
    ),
    /budget/i,
  );
  await h.post("tools/add_to_cart", { dish_id: d.dish_id, quantity: 0 }, token);
  assert.equal((await cart()).total, 0);
  await h.post("tools/add_to_cart", { dish_id: d.dish_id, quantity: 3 }, token);
  assert.equal((await cart()).items[0].quantity, 3);
});

test("shared quota atomically enforces a fixed window and resets at rollover", async () => {
  const { consumeLimit } = await import("./limits.js");
  const subject = "regression-policy";
  const now = 10000000;
  const results = await Promise.all(
    Array.from({ length: 7 }, () =>
      consumeLimit("regression", subject, 3, now),
    ),
  );
  assert.equal(results.filter(Boolean).length, 3);
  assert.equal(await consumeLimit("regression", subject, 3, now), false);
  assert.equal(await consumeLimit("regression", subject, 3, now + 60000), true);
  assert.equal(await consumeLimit("regression", "independent", 3, now), true);
});
