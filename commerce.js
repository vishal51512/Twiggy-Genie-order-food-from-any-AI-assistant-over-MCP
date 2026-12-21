import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { restaurants, cities } from "./catalogue.js";
export const db = new DatabaseSync(process.env.DB || "twiggy.db");
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT,cart TEXT DEFAULT '{}',preview TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT REFERENCES users(id),expires INTEGER);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),placed INTEGER,status TEXT,receipt TEXT);
CREATE INDEX IF NOT EXISTS history ON orders(user,placed);`);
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
          ({ bangalore: "bengaluru", "new delhi": "delhi" }[v.toLowerCase()] ||
            v.toLowerCase()),
      ),
    )
    .refine(Boolean, "Unsupported city"),
  address: str.default("City centre"),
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
  query: str.optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: z.array(str).optional(),
  max_price: num.optional(),
  min_rating: z.number().optional(),
  max_eta: num.optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
};
const order = { order_id: str.optional().describe("Defaults to latest order") };
export const specs = {
  search_restaurants: [
    "Find open restaurants with matching safe dishes in your city. ETA in minutes, prices INR, spice 0–3.",
    filters,
    z.object({ restaurants: z.array(restaurant) }),
  ],
  get_menu: [
    "Safe menu with availability.",
    { restaurant_id: str, ...filters },
    restaurant,
  ],
  add_to_cart: [
    "Add quantity, set absolute quantity (0 removes), or atomically replace a dish using replace_id.",
    {
      dish_id: str,
      quantity: num.max(99).default(1),
      mode: z.enum(["add", "set"]).default("add"),
      replace_id: str.optional(),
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
    receipt
      .partial()
      .extend({
        requires_second_confirmation: z.literal(true).optional(),
        total: num,
      }),
  ],
  track_order: ["Track an order.", order, receipt],
  cancel_order: ["Cancel before preparation begins.", order, receipt],
};
const byId = new Map(
  restaurants.flatMap((r) => r.dishes.map((d) => [d.dish_id, d])),
);
const aliases = {
  milk: ["milk", "dairy", "lactose"],
  peanut: ["peanut", "groundnut", "moongphali", "nut"],
  cashew: ["nut", "cashew", "kaju", "almond", "pistachio", "walnut"],
  wheat: ["gluten", "wheat"],
  shellfish: ["seafood", "shellfish", "prawn", "shrimp"],
  fish: ["fish", "seafood"],
  soy: ["soy", "soya"],
};
function safe(d, diet, allergens) {
  return (
    (diet === "nonveg" ||
      (d.veg && (diet !== "jain" || d.jain)) ||
      (diet === "eggetarian" && d.egg)) &&
    !d.allergens.some((a) =>
      allergens.some((x) =>
        (aliases[a] || [a]).some((k) =>
          x.toLowerCase().replace(/[ -]/g, "").includes(k),
        ),
      ),
    )
  );
}
export function simulate() {
  db.prepare(
    `UPDATE orders SET status=CASE WHEN ?-placed>=60000 THEN 'DELIVERED' WHEN ?-placed>=35000 THEN 'OUT_FOR_DELIVERY' WHEN ?-placed>=15000 THEN 'PREPARING' WHEN ?-placed>=5000 THEN 'ACCEPTED' ELSE 'PLACED' END WHERE status NOT IN ('DELIVERED','CANCELLED')`,
  ).run(...Array(4).fill(Date.now()));
}
setInterval(simulate, 1000).unref();
export function execute(user, name, args) {
  check(Object.hasOwn(specs, name), "Unknown tool");
  const [, schema, out] = specs[name],
    a = z.strictObject(schema).parse(args);
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = out.parse(run(user, name, a));
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
function run(user, name, a) {
  const row = db.prepare("SELECT * FROM users WHERE id=?").get(user),
    p = JSON.parse(row.profile),
    lines = JSON.parse(row.cart),
    preview = JSON.parse(row.preview);
  const local = restaurants.filter((r) => r.city === p.city);
  const menu = (r) => ({
    ...r,
    dishes: r.dishes.filter(
      (d) =>
        safe(d, p.diet, p.allergens) &&
        safe(d, a.diet || "nonveg", a.exclude_allergens || []) &&
        (!a.veg || d.veg) &&
        d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
        d.eta <= (a.max_eta ?? Infinity) &&
        d.spice >= (a.min_spice ?? 0) &&
        d.spice <= (a.max_spice ?? 3) &&
        d.rating >= (a.min_rating ?? 0) &&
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
        .map((r) => ({ ...r, dishes: r.dishes.slice(0, 5) })),
    };
  if (name === "get_menu") {
    const r = local.find((r) => r.restaurant_id === a.restaurant_id);
    check(r, "Restaurant unavailable");
    return menu(r);
  }
  if (name === "track_order" || name === "cancel_order") {
    simulate();
    const o = db
      .prepare(
        "SELECT * FROM orders WHERE user=? AND (? IS NULL OR id=?) ORDER BY placed DESC,rowid DESC LIMIT 1",
      )
      .get(user, a.order_id ?? null, a.order_id ?? null);
    check(o, "Order not found");
    if (name === "cancel_order") {
      check(["PLACED", "ACCEPTED"].includes(o.status), "Too late to cancel");
      o.status = "CANCELLED";
      db.prepare("UPDATE orders SET status=? WHERE id=?").run(o.status, o.id);
    }
    return { ...JSON.parse(o.receipt), order_id: o.id, status: o.status };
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
  }
  const items = Object.entries(lines).map(([id, quantity]) => ({
      ...byId.get(id),
      quantity,
    })),
    r = local.find((r) => r.restaurant_id === items[0]?.restaurant_id);
  if (items.length) check(r?.open, "Restaurant unavailable");
  for (const d of items) {
    check(
      d.restaurant_id === r.restaurant_id,
      "Choose one restaurant per order",
    );
    check(safe(d, p.diet, p.allergens), "Diet or allergy conflict");
    check(d.quantity <= 99, "Quantity too high");
  }
  const total = items.reduce((s, d) => s + d.price * d.quantity, 0),
    result = {
      items,
      total,
      restaurant: r?.name || "",
      eta: Math.max(0, ...items.map((d) => d.eta)),
    };
  check(total <= p.budget, "Above your ₹" + p.budget + " budget");
  if (name === "add_to_cart")
    db.prepare("UPDATE users SET cart=?,preview=NULL WHERE id=?").run(
      JSON.stringify(lines),
      user,
    );
  if (["view_cart", "add_to_cart"].includes(name)) return result;
  check(items.length, "Cart is empty");
  const summary = { ...result, address: p.address, city: p.city };
  if (name === "preview_order") {
    const ticket = {
      confirmation_id: secret(),
      expires_at: Date.now() + 300000,
      requires_double_confirmation: total > 2000,
    };
    db.prepare("UPDATE users SET preview=? WHERE id=?").run(
      JSON.stringify(ticket),
      user,
    );
    return { ...summary, ...ticket };
  }
  check(
    preview?.confirmation_id === a.confirmation_id &&
      preview.expires_at > Date.now(),
    "Invalid or expired confirmation",
  );
  if (total > 2000) {
    if (!preview.once) {
      db.prepare("UPDATE users SET preview=? WHERE id=?").run(
        JSON.stringify({ ...preview, once: true }),
        user,
      );
      return { requires_second_confirmation: true, total };
    }
    check(a.second_confirmation, "Second confirmation required");
  }
  const id = secret().slice(0, 16);
  db.prepare("INSERT INTO orders VALUES(?,?,?,?,?)").run(
    id,
    user,
    Date.now(),
    "PLACED",
    JSON.stringify(summary),
  );
  db.prepare("UPDATE users SET cart='{}',preview=NULL WHERE id=?").run(user);
  return { ...summary, order_id: id, status: "PLACED" };
}
