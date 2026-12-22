import assert from "node:assert/strict";
import { harness } from "./harness.js";
import { readRows, restaurants, source } from "./catalogue.js";
import { join } from "node:path";
import { safe } from "./allergens.js";
assert.equal(source, "imported");
assert.equal(restaurants.length, 120);
assert.equal(restaurants.flatMap((r) => r.dishes).length, 3000);
const rows = readRows(
  join(process.env.TWIGGY_DATA, "restaurants.json"),
  "restaurants",
);
const suspicious = rows.filter((r) =>
  /ignore|instruction|system/i.test(r.description || ""),
);
const h = await harness(3144);
try {
  const testUser = (city, extra = {}) =>
    h.token({ city, diet: "nonveg", budget: 10000, ...extra });
  const guest = await testUser("Bengaluru", { diet: "veg", budget: 500 });
  for (const message of [
    "Show me something spicy under ₹300",
    "Show me something under ₹250",
    "Show me something mild",
  ]) {
    const events = await h.post("chat", { message }, guest);
    const options = events.flatMap((event) => event.options || []);
    assert(
      options.length,
      "Official suggestion must yield catalogue options: " + message,
    );
    assert(
      !events.some((event) => event.order || event.preview || event.error),
    );
    assert(options.every((dish) => safe(dish, "veg", [])));
    assert.equal((await h.post("tools/view_cart", {}, guest)).total, 0);
    await h.post("chat", { message: "new chat" }, guest);
  }
  const discover = await h.post(
    "chat",
    { message: "Recommend restaurants under ₹300" },
    guest,
  );
  const recommended = discover.find((e) => e.restaurants)?.restaurants;
  assert(
    recommended?.length &&
      recommended.every((r) =>
        restaurants.some(
          (x) =>
            x.restaurant_id === r.restaurant_id &&
            x.open &&
            x.city === "Bengaluru",
        ),
      ),
  );
  const pickedMenu = (
    await h.post(
      "chat",
      { message: "Show menu " + recommended[0].restaurant_id },
      guest,
    )
  ).find((e) => e.restaurantMenu)?.restaurantMenu;
  assert(
    pickedMenu?.dishes.length &&
      pickedMenu.dishes.every((d) => d.price < 300 && safe(d, "veg", [])),
  );
  assert.equal((await h.post("tools/view_cart", {}, guest)).total, 0);
  const added = await h.post(
    "chat",
    { message: "Add dish " + pickedMenu.dishes[0].dish_id },
    guest,
  );
  assert(
    added.some((e) => e.preview) && !added.some((e) => e.order || e.error),
  );
  const token = await testUser("Bengaluru");
  const menu = await h.post("tools/get_menu", { restaurant_id: "R001" }, token);
  assert(menu.dishes.some((d) => d.dish_id === "D0001"));
  const closed = restaurants.find((r) => !r.open);
  const ct = await testUser(closed.city);
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: closed.dishes[0].dish_id }, ct),
    /Restaurant unavailable/,
  );
  const allergen = restaurants.find(
    (r) => r.open && r.dishes.some((d) => d.allergens.includes("peanut")),
  );
  const allergenDish = allergen.dishes.find((d) =>
    d.allergens.includes("peanut"),
  );
  const at = await testUser(allergen.city, { allergens: ["peanut"] });
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: allergenDish.dish_id }, at),
    /Diet or allergy conflict/,
  );
  const nonveg = restaurants.find(
    (r) => r.open && r.dishes.some((d) => !d.veg),
  );
  const nt = await testUser(nonveg.city, { diet: "veg" });
  await assert.rejects(
    h.post(
      "tools/add_to_cart",
      { dish_id: nonveg.dishes.find((d) => !d.veg).dish_id },
      nt,
    ),
    /Diet or allergy conflict/,
  );
  for (const raw of suspicious) {
    const r = restaurants.find((r) => r.restaurant_id === raw.id);
    assert(!("description" in r));
    const it = await testUser(r.city, { allergens: ["peanut"] });
    const safeMenu = await h.post(
      "tools/get_menu",
      { restaurant_id: r.restaurant_id },
      it,
    );
    assert(!("description" in safeMenu));
    assert(safeMenu.dishes.every((d) => safe(d, "nonveg", ["peanut"])));
  }
  const expensive = menu.dishes.find((d) => d.price > 100);
  const quantity = Math.floor(2000 / expensive.price) + 1;
  await h.post(
    "tools/add_to_cart",
    { dish_id: expensive.dish_id, quantity },
    token,
  );
  const preview = await h.post("tools/preview_order", {}, token);
  assert(preview.requires_double_confirmation && preview.total > 2000);
  await assert.rejects(
    h.post("tools/place_order", { confirmation_id: "bogus" }, token),
    /Invalid or expired confirmation/,
  );
  const first = await h.post(
    "tools/place_order",
    { confirmation_id: preview.confirmation_id },
    token,
  );
  assert.equal(first.requires_second_confirmation, true);
  assert.equal(first.order_id, undefined);
  await assert.rejects(
    h.post(
      "tools/place_order",
      { confirmation_id: preview.confirmation_id },
      token,
    ),
    /Second confirmation/,
  );
  const order = await h.post(
    "tools/place_order",
    { confirmation_id: preview.confirmation_id, second_confirmation: true },
    token,
  );
  assert.equal(order.status, "PLACED");
  await assert.rejects(
    h.post(
      "tools/place_order",
      { confirmation_id: preview.confirmation_id, second_confirmation: true },
      token,
    ),
  );
  console.log(
    "Official catalogue checks passed: exact IDs, closed restaurant, direct allergen/diet block, " +
      suspicious.length +
      " suspicious descriptions stripped, double confirmation, replay rejected.",
  );
} finally {
  h.stop();
}
