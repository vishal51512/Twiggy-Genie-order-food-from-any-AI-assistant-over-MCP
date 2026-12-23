import { fitsTaste } from "./cravings.js";
import { safe } from "./allergens.js";
import { db, transaction } from "./db.js";
export { db } from "./db.js";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import {
  restaurants,
  cities,
  deliveryPin,
  forDestination,
} from "./catalogue.js";
export const secret = () => randomBytes(32).toString("hex"),
  digest = (s) => createHash("sha256").update(s).digest("hex");
export function check(ok, msg) {
  if (!ok) throw Error(msg);
}
const str = z.string().trim().min(1).max(120),
  num = z.number().int().nonnegative(),
  diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export const profile = z.object({
  city: str
    .transform((v) =>
      cities.find(
        (c) =>
          c.toLowerCase() ===
          (cities.some((city) => city.toLowerCase() === v.toLowerCase())
            ? v.toLowerCase()
            : { bangalore: "bengaluru", "new delhi": "delhi" }[
                v.toLowerCase()
              ] || v.toLowerCase()),
      ),
    )
    .refine(Boolean, "Unsupported city"),
  address: str
    .refine((value) => {
      try {
        const pin = deliveryPin(value);
        return !!pin || !value.includes("@");
      } catch {
        return false;
      }
    }, "Use a valid latitude, longitude pair after @")
    .default("City centre"),
  diet,
  allergens: z.array(str).max(30).default([]),
  budget: num.positive().default(500),
});
const dish = z.object({
  dish_id: str,
  restaurant_id: str,
  name: str,
  price: num,
  veg: z.boolean(),
  egg: z.boolean(),
  jain: z.boolean(),
  spice: num,
  allergens: z.array(str),
  prep_minutes: num,
  eta: num,
  rating: z.number(),
});
const restaurant = z.object({
  restaurant_id: str,
  name: str,
  cuisine: str,
  city: str,
  open: z.boolean(),
  rating: z.number(),
  distance_km: z.number(),
  dishes: z.array(dish),
});
const cart = z.object({
  items: z.array(dish.extend({ quantity: num })),
  restaurant: z.string(),
  total: num,
  eta: num,
});
const receipt = cart.extend({
  order_id: str,
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  address: str,
  city: str,
});
const filters = {
  taste: z.enum(["sweet", "savory", "spicy", "mild"]).optional(),
  query: str.optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: z.array(str).optional(),
  max_price: num.optional(),
  sort_by: z.enum(["rating", "price", "eta"]).optional(),
  min_rating: z.number().optional(),
  max_eta: num.optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
};
const order = { order_id: str.optional().describe("Defaults to latest order") };
export const specs = {
  search_restaurants: [
    "Find open restaurants with matching safe dishes in your city. ETA in minutes, prices INR, spice 0–5.",
    filters,
    z.object({ restaurants: z.array(restaurant) }),
  ],
  get_menu: [
    "Safe menu with availability.",
    { restaurant_id: str, ...filters },
    restaurant,
  ],
  add_to_cart: [
    "Add quantity, set absolute quantity (0 removes), or atomically replace a dish using replace_id. For multiple additions use additional.",
    {
      dish_id: str,
      quantity: num.max(99).default(1),
      mode: z.enum(["add", "set"]).default("add"),
      replace_id: str.optional(),
      additional: z
        .array(
          z.strictObject({ dish_id: str, quantity: num.positive().max(99) }),
        )
        .max(30)
        .optional(),
    },
    cart,
  ],
  view_cart: ["View current cart.", {}, cart],
  preview_order: [
    "Review cart. Show total and request explicit approval before placing. Valid 5 minutes.",
    {},
    cart.extend({
      confirmation_id: str,
      expires_at: num,
      requires_double_confirmation: z.boolean(),
      address: str,
      city: str,
    }),
  ],
  place_order: [
    "Only after explicit approval. Above ₹2000 ask again after first call, then repeat with second_confirmation true.",
    { confirmation_id: str, second_confirmation: z.boolean().default(false) },
    receipt.partial().extend({
      requires_second_confirmation: z.literal(true).optional(),
      total: num,
    }),
  ],
  track_order: [
    "Track an order, optionally skipping cancelled orders for reordering.",
    { ...order, skip_cancelled: z.boolean().optional() },
    receipt,
  ],
  cancel_order: ["Cancel before preparation begins.", order, receipt],
};
// Chat restrictions are account-scoped until the meal is cleared (basket limits)
// or preferences are explicitly saved (diet/allergies). Keep them inside the
// existing private profile record so older deployments/schema remain compatible.
const dietRank = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
const personalKeys = ["diet", "veg", "exclude_allergens"];
const basketKeys = [
  "max_price",
  "max_eta",
  "min_spice",
  "max_spice",
  "min_rating",
];
function mergePersonal(previous, patch) {
  const result = { ...previous };
  if (
    patch.diet &&
    (!result.diet || dietRank[patch.diet] > dietRank[result.diet])
  )
    result.diet = patch.diet;
  if (patch.veg) result.veg = true;
  if (patch.exclude_allergens?.length)
    result.exclude_allergens = [
      ...new Set([
        ...(result.exclude_allergens || []),
        ...patch.exclude_allergens,
      ]),
    ];
  return result;
}
function pickKeys(obj, keys) {
  return Object.fromEntries(
    keys.filter((key) => obj[key] !== undefined).map((key) => [key, obj[key]]),
  );
}
export async function updateOrderPolicy(user, patch, mode = "personal") {
  return transaction(async () => {
    const row = await db
      .prepare(
        "SELECT profile,cart FROM twiggy_private.users WHERE id=? FOR UPDATE",
      )
      .get(user);
    check(row, "Account not found");
    const p = JSON.parse(row.profile),
      old = p.orderPolicy || {};
    let next = mergePersonal(old, pickKeys(patch, personalKeys));
    if (mode === "basket") {
      Object.assign(next, pickKeys(patch, basketKeys));
      if (patch.min_spice !== undefined) delete next.max_spice;
      if (patch.max_spice !== undefined) delete next.min_spice;
    } else if (
      mode === "reset-if-empty" &&
      !Object.keys(JSON.parse(row.cart)).length
    ) {
      next = pickKeys(next, personalKeys);
    }
    if (JSON.stringify(next) !== JSON.stringify(old)) {
      p.orderPolicy = next;
      await db
        .prepare(
          "UPDATE twiggy_private.users SET profile=?,preview=NULL WHERE id=?",
        )
        .run(JSON.stringify(p), user);
    }
    return next;
  });
}
function policyDish(d, p, { basket = false } = {}) {
  const policy = p.orderPolicy || {};
  return (
    safe(d, p.diet, p.allergens) &&
    safe(d, policy.diet || "nonveg", policy.exclude_allergens || []) &&
    (!policy.veg || d.veg) &&
    (!basket ||
      (d.eta <= (policy.max_eta ?? Infinity) &&
        d.spice >= (policy.min_spice ?? 0) &&
        d.spice <= (policy.max_spice ?? 5) &&
        d.rating >= (policy.min_rating ?? 0)))
  );
}
function resetBasketPolicy(p) {
  if (p.orderPolicy) p.orderPolicy = pickKeys(p.orderPolicy, personalKeys);
  return JSON.stringify(p);
}
const byId = new Map(
  restaurants.flatMap((r) => r.dishes.map((d) => [d.dish_id, d])),
);
export async function simulate(user) {
  const now = Date.now();
  const whereUser = user == null ? "" : " AND user_id=?";
  await db
    .prepare(
      `UPDATE twiggy_private.orders SET status=CASE WHEN ?::bigint-placed>=60000 THEN 'DELIVERED' WHEN ?::bigint-placed>=35000 THEN 'OUT_FOR_DELIVERY' WHEN ?::bigint-placed>=15000 THEN 'PREPARING' ELSE 'ACCEPTED' END WHERE status NOT IN ('DELIVERED','CANCELLED') AND placed<=?::bigint-5000${whereUser}`,
    )
    .run(now, now, now, now, ...(user == null ? [] : [user]));
}
let simulating = false;
if (!process.env.VERCEL)
  setInterval(async () => {
    if (simulating) return;
    simulating = true;
    try {
      await simulate();
    } catch {
      console.error("Twiggy order simulator could not update state");
    } finally {
      simulating = false;
    }
  }, 1000).unref();

export async function execute(user, name, args) {
  check(Object.hasOwn(specs, name), "Unknown tool");
  const [, schema, out] = specs[name],
    a = z.strictObject(schema).parse(args);
  return transaction(async () => out.parse(await run(user, name, a)));
}
async function run(user, name, a) {
  const row = await db
    .prepare("SELECT * FROM twiggy_private.users WHERE id=? FOR UPDATE")
    .get(user);
  check(row, "Account not found");
  const p = JSON.parse(row.profile),
    lines = JSON.parse(row.cart),
    originalLines = { ...lines },
    preview = JSON.parse(row.preview);
  const pin = deliveryPin(p.address);
  const local = restaurants
    .filter((r) => r.city === p.city)
    .map((r) => forDestination(r, pin));

  const menu = (r) => ({
    ...r,
    dishes: r.dishes.filter(
      (d) =>
        fitsTaste(d, r.cuisine, a.taste) &&
        policyDish(d, p) &&
        safe(d, a.diet || "nonveg", a.exclude_allergens || []) &&
        (!a.veg || d.veg) &&
        d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
        d.eta <= (a.max_eta ?? Infinity) &&
        d.spice >= (a.min_spice ?? 0) &&
        d.spice <= (a.max_spice ?? 5) &&
        Math.min(r.rating, d.rating) >= (a.min_rating ?? 0) &&
        r.cuisine.toLowerCase().includes(a.cuisine?.toLowerCase() || "") &&
        (!a.query ||
          a.query
            .toLowerCase()
            .split(/\s+/)
            .every((w) =>
              (r.name + " " + r.cuisine + " " + d.name)
                .toLowerCase()
                .includes(w),
            )),
    ),
  });
  if (name === "search_restaurants")
    return {
      restaurants: local
        .filter((r) => r.open)
        .map(menu)
        .filter((r) => r.dishes.length)
        .map((r) => ({
          ...r,
          dishes: r.dishes
            .sort((x, y) =>
              a.sort_by === "price"
                ? x.price - y.price
                : a.sort_by === "eta"
                  ? x.eta - y.eta
                  : a.sort_by === "rating"
                    ? y.rating - x.rating
                    : 0,
            )
            .slice(0, 5),
        })),
    };
  if (name === "get_menu") {
    const r = local.find((r) => r.restaurant_id === a.restaurant_id);
    check(r, "Restaurant unavailable");
    return menu(r);
  }
  if (name === "track_order" || name === "cancel_order") {
    await simulate(user);
    const o = await db
      .prepare(
        "SELECT * FROM twiggy_private.orders WHERE user_id=? AND (?::text IS NULL OR id=?) AND (?::int=0 OR status!='CANCELLED') ORDER BY placed DESC,seq DESC LIMIT 1",
      )
      .get(
        user,
        a.order_id ?? null,
        a.order_id ?? null,
        Number(!!a.skip_cancelled),
      );
    check(o, "Order not found");
    if (name === "cancel_order") {
      check(["PLACED", "ACCEPTED"].includes(o.status), "Too late to cancel");
      o.status = "CANCELLED";
      await db
        .prepare("UPDATE twiggy_private.orders SET status=? WHERE id=?")
        .run(o.status, o.id);
    }
    return { ...JSON.parse(o.receipt), order_id: o.id, status: o.status };
  }
  // Earlier demo carts reference synthetic IDs. Treat unavailable legacy items as
  // empty until the next explicit cart write, retaining historical order receipts.
  if (
    name === "add_to_cart" ||
    name === "view_cart" ||
    name === "preview_order" ||
    name === "place_order"
  ) {
    for (const id of Object.keys(lines)) if (!byId.has(id)) delete lines[id];
  }
  if (name === "add_to_cart") {
    check(byId.has(a.dish_id), "Unknown dish");
    if (a.replace_id) {
      check(Object.hasOwn(lines, a.replace_id), "Dish missing from cart");
      delete lines[a.replace_id];
    }
    if (!a.quantity) delete lines[a.dish_id];
    else
      lines[a.dish_id] =
        (a.mode === "set" ? 0 : lines[a.dish_id] || 0) + a.quantity;
    for (const item of a.additional ?? []) {
      check(byId.has(item.dish_id), "Unknown dish");
      lines[item.dish_id] = (lines[item.dish_id] || 0) + item.quantity;
    }
  }
  const items = Object.entries(lines).map(([id, quantity]) => ({
      ...byId.get(id),
      quantity,
    })),
    r = local.find((r) => r.restaurant_id === items[0]?.restaurant_id);
  if (items.length) check(r?.open, "Restaurant unavailable");
  if (pin && r)
    for (const item of items)
      item.eta = item.prep_minutes + Math.ceil(r.distance_km * 3);
  const reducing =
    name === "add_to_cart" &&
    !a.replace_id &&
    !a.additional?.length &&
    Object.entries(lines).every(([id, q]) => q <= (originalLines[id] || 0));
  for (const d of items) {
    check(
      d.restaurant_id === r.restaurant_id,
      "Choose one restaurant per order",
    );
    if (name !== "view_cart" && !reducing)
      check(
        policyDish(d, p, { basket: true }),
        "Diet, allergy or active order limit conflict",
      );
    check(d.quantity <= 99, "Quantity too high");
  }
  const total = items.reduce((s, d) => s + d.price * d.quantity, 0),
    result = {
      items,
      total,
      restaurant: r?.name || "",
      eta: Math.max(0, ...items.map((d) => d.eta)),
    };
  const cap = Math.min(p.budget, p.orderPolicy?.max_price ?? Infinity);
  if (name !== "view_cart" && !reducing)
    check(total <= cap, "Above your ₹" + cap + " active order budget");
  if (name === "add_to_cart") {
    await db
      .prepare(
        "DELETE FROM twiggy_private.invites WHERE owner=? AND restaurant!=?",
      )
      .run(user, r?.restaurant_id ?? "");
    await db
      .prepare(
        "UPDATE twiggy_private.users SET cart=?,preview=NULL,profile=? WHERE id=?",
      )
      .run(
        JSON.stringify(lines),
        items.length ? JSON.stringify(p) : resetBasketPolicy(p),
        user,
      );
  }
  if (["view_cart", "add_to_cart"].includes(name)) return result;
  check(items.length, "Cart is empty");
  const summary = { ...result, address: p.address, city: p.city };
  if (name === "preview_order") {
    const ticket = {
      snapshot: digest(JSON.stringify(summary)),
      confirmation_id: secret(),
      expires_at: Date.now() + 300000,
      requires_double_confirmation: total > 2000,
    };
    await db
      .prepare("UPDATE twiggy_private.users SET preview=? WHERE id=?")
      .run(JSON.stringify(ticket), user);
    return { ...summary, ...ticket };
  }
  check(
    preview?.confirmation_id === a.confirmation_id &&
      preview.expires_at > Date.now() &&
      preview.snapshot === digest(JSON.stringify(summary)),
    "Invalid or expired confirmation",
  );
  if (total > 2000) {
    if (!preview.once) {
      await db
        .prepare("UPDATE twiggy_private.users SET preview=? WHERE id=?")
        .run(JSON.stringify({ ...preview, once: true }), user);
      return { requires_second_confirmation: true, total };
    }
    check(a.second_confirmation, "Second confirmation required");
  }
  const id = secret().slice(0, 16);
  await db
    .prepare(
      "INSERT INTO twiggy_private.orders(id,user_id,placed,status,receipt) VALUES(?,?,?,?,?)",
    )
    .run(id, user, Date.now(), "PLACED", JSON.stringify(summary));
  await db
    .prepare(
      "UPDATE twiggy_private.users SET cart='{}',preview=NULL,profile=? WHERE id=?",
    )
    .run(resetBasketPolicy(p), user);
  await db
    .prepare("DELETE FROM twiggy_private.invites WHERE owner=?")
    .run(user);
  return { ...summary, order_id: id, status: "PLACED" };
}

// A group link grants only the right to see eligible dishes and add one serving.
// Re-read both profiles and the original restaurant in the same transaction.
export async function group(user, action, args) {
  return transaction(async () => {
    let result;
    if (action === "create") {
      const cart = await run(user, "view_cart", {});
      check(cart.items.length, "Choose a restaurant by adding a dish first");
      const key = secret(),
        expires = Date.now() + 1800000;
      await db
        .prepare(
          "INSERT INTO twiggy_private.invites(code,owner,restaurant,expires) VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET code=excluded.code, restaurant=excluded.restaurant, expires=excluded.expires",
        )
        .run(digest(key), user, cart.items[0].restaurant_id, expires);
      result = { key, expires };
    } else if (action === "stop") {
      await db
        .prepare("SELECT id FROM twiggy_private.users WHERE id=? FOR UPDATE")
        .get(user);
      await db
        .prepare("DELETE FROM twiggy_private.invites WHERE owner=?")
        .run(user);
      result = { closed: true };
    } else {
      const key = z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .parse(args.key);
      let invite = await db
        .prepare(
          "SELECT * FROM twiggy_private.invites WHERE code=? AND expires>?",
        )
        .get(digest(key), Date.now());
      check(invite, "Invite expired or closed");
      // Recheck the invitation under the same owner lock used by checkout/cart writes.
      await db
        .prepare("SELECT id FROM twiggy_private.users WHERE id=? FOR UPDATE")
        .get(invite.owner);
      invite = await db
        .prepare(
          "SELECT * FROM twiggy_private.invites WHERE code=? AND expires>?",
        )
        .get(digest(key), Date.now());
      check(invite, "Invite expired or closed");
      const guestRow = await db
        .prepare("SELECT profile FROM twiggy_private.users WHERE id=?")
        .get(user);
      const guest = JSON.parse(guestRow.profile);
      const owner = await db
        .prepare("SELECT profile FROM twiggy_private.users WHERE id=?")
        .get(invite.owner);
      const basket = await run(invite.owner, "view_cart", {});
      const remaining = JSON.parse(owner.profile).budget - basket.total;
      const menu = await run(invite.owner, "get_menu", {
        restaurant_id: invite.restaurant,
        diet: guest.orderPolicy?.veg
          ? guest.diet === "jain" || guest.orderPolicy.diet === "jain"
            ? "jain"
            : "veg"
          : dietRank[guest.orderPolicy?.diet] > dietRank[guest.diet]
            ? guest.orderPolicy.diet
            : guest.diet,
        exclude_allergens: [
          ...guest.allergens,
          ...(guest.orderPolicy?.exclude_allergens || []),
        ],
        max_price: Math.min(guest.budget, remaining),
      });
      check(menu.open, "Restaurant closed");
      if (action === "menu") result = restaurant.parse(menu);
      else {
        check(
          action === "add" &&
            menu.dishes.some((d) => d.dish_id === args.dish_id),
          "Unavailable group item",
        );
        await run(invite.owner, "add_to_cart", {
          dish_id: args.dish_id,
          mode: "add",
          quantity: 1,
        });
        result = { added: true };
      }
    }
    return result;
  });
}
