import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePreferences,
  stripExcludedPhrases,
  matchesDislike,
  CROSS_CONTACT,
} from "./preferences.js";
import { safe, supportedAllergen } from "./allergens.js";
import { inferCraving } from "./cravings.js";
import { harness } from "./harness.js";

test("picky constraints distinguish texture, food dislikes and strict ingredients", () => {
  const p = parsePreferences(
    "i hate onions and garlic, show something mild under ₹250",
  );
  assert.deepEqual(p.dislikes, ["onion", "garlic"]);
  assert.deepEqual(p.strict, []);
  assert(!p.cleaned.includes("garlic"));
  assert(matchesDislike("Garlic Dosa", p.dislikes));
  assert(!matchesDislike("Plain Dosa", p.dislikes));
  assert(
    !stripExcludedPhrases("i need food for my severe peanut allergy").includes(
      "peanut",
    ),
  );
  assert(
    parsePreferences("I need food guaranteed safe for my severe peanut allergy")
      .guarantee,
  );
  assert.deepEqual(
    parsePreferences("make it less oily and no coriander").strict,
    ["coriander"],
  );
  assert.equal(
    inferCraving("something crispy and mild, not spicy", null, false).style,
    "crunchy",
  );
  assert(supportedAllergen("tree nuts"));
  assert(
    parsePreferences("I have a strawberry allergy").strict.includes(
      "strawberry",
    ),
  );
  assert.deepEqual(
    parsePreferences(
      "I am allergic to strawberries and peanuts, find something mild",
    ).strict.sort(),
    ["peanut", "strawberries"],
  );
  assert(
    !safe({ veg: true, jain: true, allergens: [] }, "jain", ["coriander"]),
  );
  assert(
    !safe({ veg: true, jain: true, allergens: [] }, "jain", [CROSS_CONTACT]),
  );
});

test("picky follow-up stays read-only and unverifiable strict exclusions block direct checkout", async (t) => {
  const h = await harness(3198);
  t.after(h.stop);
  const token = await h.token({
    diet: "jain",
    allergens: ["peanuts"],
    budget: 250,
  });
  const send = (message) => h.post("chat", { message }, token);
  const txt = (events) => events.map((e) => e.text || "").join("");
  const first = await send(
    "Something sweet and creamy but not spicy under ₹200",
  );
  assert(first.some((e) => e.options));
  const follow = await send(
    "Make it crunchy, keep the same budget and no peanuts",
  );
  assert(!follow.some((e) => e.preview || e.order || e.tool === "add_to_cart"));
  const options = follow.find((e) => e.options)?.options || [];
  assert(
    options.every(
      (d) =>
        d.price < 200 && d.jain && d.spice <= 1 && /crispy/i.test(d.reason),
    ),
  );
  if (!options.length) assert.match(txt(follow), /crunchy option/);
  const soft = await send(
    "I hate onions and garlic, show something mild under ₹250",
  );
  assert.match(txt(soft), /catalogue lacks full recipes/);
  const strict = await send("Make it less oily and no coriander");
  assert.match(txt(strict), /can’t verify the absence of coriander/);
  assert.match(txt(strict), /Oil content is not recorded/);
  assert.equal(
    (await h.post("tools/search_restaurants", {}, token)).restaurants.length,
    0,
  );
  assert.equal((await h.post("tools/view_cart", {}, token)).total, 0);

  const severeToken = await h.token({ diet: "veg", budget: 500 });
  const restaurants = (
    await h.post("tools/search_restaurants", {}, severeToken)
  ).restaurants;
  const id = restaurants[0].dishes[0].dish_id;
  const severe = await h.post(
    "chat",
    {
      message:
        "I need food that is guaranteed safe for my severe peanut allergy",
    },
    severeToken,
  );
  assert.match(txt(severe), /cannot verify kitchen cross-contact/);
  await assert.rejects(
    h.post("tools/add_to_cart", { dish_id: id, quantity: 1 }, severeToken),
    /allergy/,
  );
  const lowToken = await h.token({ diet: "veg", budget: 500 });
  const low = await h.post(
    "chat",
    { message: "I want a gluten-free meal under ₹1" },
    lowToken,
  );
  assert.match(txt(low), /No positive-priced meal/);
  for (const e of [first, follow, soft, strict, severe, low])
    assert(!e.some((x) => x.order || x.tool === "place_order"));
});
