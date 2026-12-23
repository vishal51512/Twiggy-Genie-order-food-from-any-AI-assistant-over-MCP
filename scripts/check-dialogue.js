// Independent synthetic multi-turn regression matrix; no organizer gold data or model keys.
import assert from "node:assert/strict";
import { harness } from "../harness.js";
import { safe } from "../allergens.js";
const profiles = ["Bengaluru", "Delhi", "Pune"].flatMap((city) =>
  ["veg", "jain", "nonveg"].flatMap((diet) =>
    [150, 300, 800].map((budget) => ({
      city,
      diet,
      budget,
      allergens: budget === 300 ? ["peanut"] : [],
    })),
  ),
);
const suites = [
  "fresh cravings",
  "negation and allergies",
  "restaurant exploration",
  "explicit consent",
];
let passed = 0;
for (const [i, suite] of suites.entries()) {
  const h = await harness(3250 + i);
  try {
    for (const p of profiles) {
      const tok = await h.token(p);
      const cart = () => h.post("tools/view_cart", {}, tok);
      const send = async (message) => {
        const ev = await h.post("chat", { message }, tok);
        assert(!ev.some((e) => e.error || e.order), suite + ": " + message);
        return ev;
      };
      function browse(ev, predicate = () => true, additional = []) {
        assert(!ev.some((e) => e.preview || e.tool === "add_to_cart"));
        const options = ev.find((e) => e.options)?.options || [];
        assert(
          options.every(
            (d) =>
              d.price <= p.budget &&
              safe(d, p.diet, [...p.allergens, ...additional]) &&
              predicate(d),
          ),
          suite,
        );
        return options;
      }
      if (suite === "fresh cravings") {
        browse(
          await send("Something spicy under ₹200"),
          (d) => d.price < 200 && d.spice >= 3,
        );
        browse(await send("Something sweet but light"), (d) => d.spice <= 1);
        browse(await send("Quick meal within 20 minutes"), (d) => d.eta <= 20);
        assert.equal((await cart()).total, 0);
      } else if (suite === "negation and allergies") {
        browse(await send("Something not spicy"), (d) => d.spice <= 1);
        await send("I am allergic to peanuts");
        browse(await send("Something crunchy"), () => true, ["peanut"]);
        await send("new chat");
        browse(await send("Something sweet"), () => true, ["peanut"]);
        assert.equal((await cart()).total, 0);
      } else if (suite === "restaurant exploration") {
        const restaurants =
          (await send("Recommend restaurants")).find((e) => e.restaurants)
            ?.restaurants || [];
        if (restaurants.length) {
          const menu = (
            await send("Show menu " + restaurants[0].restaurant_id)
          ).find((e) => e.restaurantMenu)?.restaurantMenu;
          assert(
            menu?.dishes.every(
              (d) => safe(d, p.diet, p.allergens) && d.price <= p.budget,
            ),
          );
          assert.equal((await cart()).total, 0);
          const d = menu.dishes[0];
          if (d) {
            const ev = await send("Add dish " + d.dish_id);
            assert.equal(ev.find((e) => e.preview)?.preview.total, d.price);
            if (restaurants[1]) {
              const other = (
                await send("Show menu " + restaurants[1].restaurant_id)
              ).find((e) => e.restaurantMenu)?.restaurantMenu;
              assert(other?.dishes.length);
              const blocked = await send("Add dish " + other.dishes[0].dish_id);
              assert(
                !blocked.some((e) => e.preview || e.tool === "add_to_cart"),
              );
              assert.equal((await cart()).total, d.price);
            }
          }
        }
      } else {
        assert(!(await send("yes")).some((e) => e.tool === "place_order"));
        const ev = await send("order something spicy under ₹200");
        const preview = ev.find((e) => e.preview)?.preview;
        if (preview)
          assert(
            preview.total < 200 &&
              preview.total <= p.budget &&
              preview.items.every(
                (d) => d.spice >= 3 && safe(d, p.diet, p.allergens),
              ),
          );
        const before = await cart();
        await send("no");
        assert(!(await send("yes")).some((e) => e.tool === "place_order"));
        assert.deepEqual(await cart(), before);
      }
      passed++;
    }
  } finally {
    h.stop();
  }
}
console.log({
  suite: "synthetic multi-turn rules-only",
  passed,
  total: profiles.length * suites.length,
});
