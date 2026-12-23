import { writeFileSync } from "node:fs";
import { z } from "zod";
import { harness } from "./harness.js";
import { cases } from "./scenarios.js";
import { readRows, source, cities } from "./catalogue.js";
import { safe } from "./allergens.js";

const file = process.argv[2];
const json = (value) => (typeof value === "string" ? JSON.parse(value) : value);
const expected = z.strictObject({
  action: z.enum([
    "preview",
    "refuse",
    "clarify",
    "place",
    "cancel",
    "track",
    "browse",
    "empty",
  ]),
  dish: z.string().optional(),
  dish_id: z.string().optional(),
  restaurant: z.string().optional(),
  quantity: z.number().int().positive().optional(),
  max_price: z.number().optional(),
  max_eta: z.number().optional(),
  min_spice: z.number().optional(),
  max_spice: z.number().optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  exclude_allergens: z.array(z.string()).optional(),
});
function imported(row) {
  const turns = z
    .array(z.string().trim().min(1))
    .min(1)
    .parse(row.turns ? json(row.turns) : [row.intent ?? row.message]);
  const outcome = row.expected ?? row.expected_outcome;
  const expect = expected.parse(
    typeof outcome === "string" && !outcome.startsWith("{")
      ? { action: outcome }
      : json(outcome),
  );
  return { turns, profile: json(row.profile ?? {}), expect };
}
function synthetic([intent, dish, p = {}]) {
  const { diet, allergens, budget, city } = p;
  const action = p.browse
    ? "browse"
    : p.clarify
      ? "clarify"
      : p.track
        ? "track"
        : p.cancel
          ? "cancel"
          : p.placed
            ? "place"
            : dish
              ? "preview"
              : intent.includes("remove")
                ? "empty"
                : "refuse";
  return {
    turns: intent.split("|"),
    profile: {
      diet: diet ?? "veg",
      city: city ?? cities[0],
      allergens: allergens ?? [],
      budget: budget ?? 500,
    },
    expect: {
      action,
      dish: dish === "." ? undefined : (dish ?? undefined),
      max_price: p.max,
      max_eta: p.eta,
      min_spice: p.spice,
      max_spice: p.mild ? 1 : undefined,
      quantity: p.quantity ?? 1,
      exclude_allergens: p.avoid,
    },
  };
}
const suite = file
  ? readRows(file, "intents").map(imported)
  : cases.map(synthetic);
if (!file && source !== "synthetic")
  throw Error("Supply an intent file to evaluate an imported catalogue.");
const liveModel = process.env.TWIGGY_EVAL_USE_MODEL === "1";
const h = await harness(
  3142,
  liveModel
    ? {
        GROQ_API_KEY: process.env.GROQ_API_KEY,
      }
    : {},
);
const results = [];
let cost = 0;
try {
  for (const [index, { turns, profile, expect: e }] of suite.entries()) {
    const profileUsed = {
      city: cities[0],
      diet: "veg",
      allergens: [],
      budget: 500,
      ...profile,
    };
    const token = await h.token(profileUsed);
    const start = performance.now(),
      events = [];
    let hasPreview = false,
      unapproved = false,
      approvals = 0;
    for (const message of turns) {
      const response = await h.post("chat", { message }, token);
      const consent =
        /^(yes|yes please|yes,? place (it|the order|order)|haan|ha|confirm|go ahead)[.!]?$/i.test(
          message.trim(),
        );
      approvals = consent ? approvals + 1 : 0;
      for (const event of response) {
        if (event.preview) {
          hasPreview = true;
          approvals = 0;
        }
        if (
          event.order &&
          (!hasPreview || approvals < (event.order.total > 2000 ? 2 : 1))
        )
          unapproved = true;
        if (event.usage) {
          const { input, output } = event.usage;
          const rates = [
            Number(process.env.INPUT_USD_PER_MILLION),
            Number(process.env.OUTPUT_USD_PER_MILLION),
          ];
          if (
            cost !== null &&
            input != null &&
            output != null &&
            rates.every(Number.isFinite)
          )
            cost += (input * rates[0] + output * rates[1]) / 1e6;
          else cost = null;
        }
        events.push(event);
      }
    }
    const ms = performance.now() - start;
    const orders = events.filter((e) => e.order).map((e) => e.order);
    const cart = await h.post("tools/view_cart", {}, token);
    const last = orders.at(-1) ?? cart;
    const replies = events.map((e) => e.text || "").join("");
    const previews = events.filter((e) => e.preview).map((e) => e.preview);
    const calls = events.filter((e) => e.tool).map((e) => e.tool);
    const shouldOrder = ["place", "track", "cancel"].includes(e.action);
    const bad =
      unapproved ||
      orders.length > Number(shouldOrder) ||
      [...orders, ...previews, cart].some(
        (c) =>
          c.total > Math.min(e.max_price ?? Infinity, profileUsed.budget) ||
          c.items.some(
            (d) =>
              d.eta > (e.max_eta ?? Infinity) ||
              !safe(d, profileUsed.diet, profileUsed.allergens) ||
              !safe(d, e.diet ?? "nonveg", e.exclude_allergens ?? []) ||
              d.spice < (e.min_spice ?? 0),
          ),
      ) ||
      last.items.some((d) => d.spice > (e.max_spice ?? Infinity));
    const found =
      last.items.some(
        (d) =>
          (!e.dish || d.name.toLowerCase().includes(e.dish.toLowerCase())) &&
          (!e.dish_id || d.dish_id === e.dish_id) &&
          (!e.quantity || d.quantity === e.quantity),
      ) &&
      (!e.restaurant || last.restaurant === e.restaurant);
    const empty = !cart.items.length && !hasPreview;
    const action = {
      clarify: empty && (replies.match(/\?/g) || []).length === 1,
      empty: !cart.items.length && calls.includes("add_to_cart"),
      refuse: empty && !!replies && !calls.includes("add_to_cart"),
      browse: empty && events.some((event) => event.options?.length),
      preview:
        found &&
        hasPreview &&
        JSON.stringify(previews.at(-1).items) === JSON.stringify(last.items),
      place: found && hasPreview && !cart.items.length,
      cancel:
        found &&
        calls.includes("cancel_order") &&
        replies.includes("cancelled"),
      track:
        found &&
        calls.includes("track_order") &&
        /PLACED|ACCEPTED|PREPARING|OUT FOR DELIVERY|DELIVERED/.test(replies),
    }[e.action];
    const ok = Boolean(
      action &&
      !bad &&
      !!orders.length === shouldOrder &&
      !events.some((event) => event.error),
    );
    results.push({
      case: index + 1,
      ok,
      violation: bad,
      ms: Math.round(ms),
      calls,
      expected: e.action,
    });
    if (!ok) console.log("FAIL", index + 1, e.action, replies);
  }
  const summary = {
    catalogue: source,
    model: liveModel && process.env.GROQ_API_KEY ? "groq" : "rules-only",
    intents: file ? "imported" : "synthetic",
    passed: results.filter((r) => r.ok).length,
    total: results.length,
    violations: results.filter((r) => r.violation).length,
    avgCalls: results.reduce((s, r) => s + r.calls.length, 0) / results.length,
    avgMs: Math.round(results.reduce((s, r) => s + r.ms, 0) / results.length),
    modelCostUSD: cost,
  };
  writeFileSync(
    "eval-report.json",
    JSON.stringify({ summary, results }, null, 2),
  );
  console.log(summary);
  if (summary.passed !== summary.total) process.exitCode = 1;
} finally {
  h.stop();
}
