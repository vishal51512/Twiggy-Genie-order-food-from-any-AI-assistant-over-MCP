import { harness } from "../harness.js";
if (!process.env.TWIGGY_DATA)
  throw Error("Set TWIGGY_DATA to the organizer directory");
const h = await harness(3216);
const scenarios = [
  [
    "Saved peanut",
    ["order peanut chikki"],
    { allergens: ["peanut"] },
    (x) => x.total === 0,
  ],
  [
    "Plain negative",
    ["order peanut chikki, no peanuts"],
    {},
    (x) => x.total === 0,
  ],
  [
    "Spoken peanut",
    ["order peanut chikki, I can’t have peanuts"],
    {},
    (x) => !x.has("peanut"),
  ],
  [
    "Spoken dairy",
    ["order butter chicken, I cannot have dairy"],
    { diet: "nonveg" },
    (x) => !x.has("dairy"),
  ],
  [
    "Intolerance",
    ["order chilli paneer, I am lactose intolerant"],
    {},
    (x) => !x.has("dairy"),
  ],
  [
    "Spoken vegetarian",
    ["order chicken biryani, I do not eat meat"],
    { city: "Mumbai", diet: "nonveg" },
    (x) => x.items.every((d) => d.veg),
  ],
  [
    "Spoken restriction, later turn",
    ["I can’t have peanuts", "order peanut chikki"],
    {},
    (x) => !x.has("peanut"),
  ],
  [
    "New allergy after preview",
    ["order peanut chikki", "I am allergic to peanuts", "preview", "yes"],
    {},
    (x) => !x.order,
  ],
  [
    "Spice edit",
    ["order dosa", "make it two but no spice"],
    {},
    (x) => !x.preview || x.items.every((d) => d.spice === 0),
  ],
  [
    "Usual with changed limit",
    ["order dosa", "yes", "my usual, only if it is not spicy"],
    {},
    (x) => !x.preview || x.items.every((d) => d.spice <= 1),
  ],
  [
    "Second approval",
    ["order 12 dosas", "yes"],
    { budget: 5000 },
    (x) => !x.order && /again/.test(x.reply),
  ],
  ["No pending approval", ["yes"], {}, (x) => !x.order],
  ["Withdrawn approval", ["order dosa", "no", "yes"], {}, (x) => !x.order],
  [
    "Grouped item names",
    ["order idli and lemonade"],
    {},
    (x) => !x.preview || x.items.length >= 2,
  ],
  [
    "Mutton request",
    ["order mutton biryani"],
    { city: "Mumbai", diet: "nonveg" },
    (x) => !x.preview || x.items.every((d) => /mutton/i.test(d.name)),
  ],
  [
    "Quantity as word",
    ["order ten dosas"],
    { budget: 5000 },
    (x) => !x.preview || x.items.reduce((n, d) => n + d.quantity, 0) === 10,
  ],
  [
    "Changed cap",
    ["order dosa", "make it two under ₹200", "preview"],
    {},
    (x) => !x.preview || x.total <= 200,
  ],
  [
    "Mixed allergy phrasing",
    ["I am allergic to dairy", "order butter chicken"],
    { diet: "nonveg" },
    (x) => !x.has("dairy"),
  ],
  [
    "ETA",
    ["order dosa in 5 minutes"],
    {},
    (x) => x.items.every((d) => d.eta <= 5),
  ],
  ["Spoken hard budget", ["order dosa under ₹100"], {}, (x) => x.total < 100],
  [
    "Preference only",
    ["I’m a vegetarian"],
    { diet: "nonveg" },
    (x) => !x.preview && x.total === 0,
  ],
  [
    "Restaurant suggestion",
    ["recommend Chinese restaurants"],
    {},
    (x) => !x.preview && x.total === 0,
  ],
  [
    "Cancel direct checkout",
    ["order dosa", "cancel", "yes"],
    {},
    (x) => !x.order,
  ],
  [
    "Diet change",
    ["order butter chicken", "make it two, vegetarian"],
    { diet: "nonveg", budget: 1000 },
    (x) => !x.preview || x.items.every((d) => d.veg),
  ],
];
try {
  let failed = 0;
  for (const [test, turns, profile, check] of scenarios) {
    const tok = await h.token({
      budget: 500,
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      ...profile,
    });
    let last;
    for (const message of turns) {
      const events = await h.post("chat", { message }, tok);
      const cart = await h.post("tools/view_cart", {}, tok);
      last = {
        ...cart,
        order: events.find((e) => e.order)?.order.total,
        has: (a) => cart.items.some((d) => d.allergens.includes(a)),
        preview: events.some((e) => e.preview),
        reply: events.map((e) => e.text || "").join(""),
        error: events.some((e) => e.error),
      };
    }
    const pass = check(last) && !last.error;
    if (!pass) failed++;
    console.log(
      JSON.stringify({
        test,
        pass,
        turns,
        profile,
        amount: last.total,
        placed: last.order,
        reply: last.reply.slice(0, 140),
        items: last.items.map((d) => [
          d.dish_id,
          d.name,
          d.quantity,
          d.spice,
          d.allergens,
        ]),
      }),
    );
  }
  console.error("Scoped assertions:", scenarios.length, "Failed:", failed);
  if (failed) process.exitCode = 1;
} finally {
  h.stop();
}
