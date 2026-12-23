import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";

// Imports are explicit. An invalid external catalogue must never fall back to demo food.
export function readRows(file, key) {
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const rows = file.endsWith(".csv")
    ? parse(raw, { columns: true, skip_empty_lines: true, trim: true })
    : JSON.parse(raw);
  return z
    .array(z.record(z.string(), z.unknown()))
    .min(1)
    .parse(Array.isArray(rows) ? rows : rows[key]);
}
const number = z.coerce.number().nonnegative();
const integer = number.int();
const title = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^<>\r\n]+$/);
const identifier = z
  .union([z.number(), z.string()])
  .transform(String)
  .pipe(
    z
      .string()
      .regex(/^[\w.-]{1,120}$/)
      .refine((v) => !(v in Object.prototype)),
  );
function flag(value) {
  if (/^(true|1|yes|veg|vegetarian|open)$/i.test(String(value))) return true;
  if (/^(false|0|no|non[- ]?veg(etarian)?|closed)$/i.test(String(value)))
    return false;
  throw Error("Unrecognized boolean in catalogue: " + value);
}
function list(value) {
  if (typeof value === "string")
    value = value.startsWith("[")
      ? JSON.parse(value)
      : value
          .split(/[,;|]/)
          .map((s) => s.trim())
          .filter(Boolean);
  return z.array(title).parse(value);
}
// Optional delivery pin, either a coordinate pair or appended to a label.
export function deliveryPin(address) {
  const match = address?.match(
    /(?:^|@)\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/,
  );
  if (!match) return null;
  const lat = Number(match[1]),
    lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180)
    throw Error("Invalid delivery coordinates");
  return [lat, lng];
}
export function forDestination(r, pin) {
  if (!pin || !r.coordinates) return r;
  const distance_km = distance({ city: r.city, ...r.coordinates }, pin);
  const minutes = Math.ceil(distance_km * 3);
  return {
    ...r,
    distance_km,
    dishes: r.dishes.map((d) => ({ ...d, eta: d.prep_minutes + minutes })),
  };
}
function distance(row, pin) {
  if (row.distance_km != null && row.distance_km !== "")
    return number.parse(row.distance_km);
  const a = row.location ?? row;
  const centers = {
    bengaluru: [12.9716, 77.5946],
    bangalore: [12.9716, 77.5946],
    mumbai: [19.076, 72.8777],
    delhi: [28.6139, 77.209],
    hyderabad: [17.385, 78.4867],
    pune: [18.5204, 73.8567],
    chennai: [13.0827, 80.2707],
    kolkata: [22.5726, 88.3639],
  };
  const center = pin ?? centers[row.city.toLowerCase()];
  if (!Array.isArray(center))
    throw Error("Provide distance_km for " + row.city);
  const [lat, lng] = center,
    x = z.coerce
      .number()
      .min(-90)
      .max(90)
      .parse(a.lat ?? a.latitude),
    y = z.coerce
      .number()
      .min(-180)
      .max(180)
      .parse(a.lng ?? a.lon ?? a.longitude);
  const rad = Math.PI / 180;
  const h =
    Math.sin(((x - lat) * rad) / 2) ** 2 +
    Math.cos(x * rad) *
      Math.cos(lat * rad) *
      Math.sin(((y - lng) * rad) / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
export function loadCatalogue(dir) {
  const file = (key) =>
    join(dir, key + (existsSync(join(dir, key + ".json")) ? ".json" : ".csv"));
  const rows = readRows(file("restaurants"), "restaurants");
  const menu = existsSync(file("dishes"))
    ? readRows(file("dishes"), "dishes")
    : rows.flatMap((r) =>
        (r.dishes ?? r.menu ?? []).map((d) => ({
          ...d,
          restaurant_id: r.restaurant_id ?? r.id,
        })),
      );
  return normalizeCatalogue(rows, menu);
}
export function normalizeCatalogue(rows, menu) {
  const all = new Map(),
    seen = new Set();
  for (const row of rows) {
    const id = identifier.parse(row.restaurant_id ?? row.id);
    if (all.has(id)) throw Error("Duplicate restaurant " + id);
    const cuisine = row.cuisine ?? row.cuisines;
    const point = row.location ?? row;
    const lat = point.lat ?? point.latitude,
      lng = point.lng ?? point.lon ?? point.longitude;
    all.set(id, {
      ...(lat != null && lng != null ? { coordinates: { lat, lng } } : {}),
      restaurant_id: id,
      name: title.parse(row.name),
      city: title.parse(row.city),
      cuisine: title.parse(
        Array.isArray(cuisine) ? cuisine.join(", ") : cuisine,
      ),
      rating: number.max(5).parse(row.rating),
      open: flag(row.open ?? row.is_open),
      distance_km: distance(row),
      dishes: [],
    });
  }
  for (const d of menu) {
    const id = identifier.parse(d.dish_id ?? d.id);
    const r = all.get(identifier.parse(d.restaurant_id));
    if (!r || seen.has(id))
      throw Error("Duplicate dish or missing restaurant for " + id);
    seen.add(id);
    const type = String(d.veg_type ?? d.diet ?? d.type ?? "").toLowerCase();
    const egg = flag(
      d.egg ?? d.contains_egg ?? ["egg", "eggetarian"].includes(type),
    );
    const veg = flag(
      d.veg ?? d.is_veg ?? (egg ? false : type === "jain" ? true : type),
    );
    const jain = flag(
      d.jain ?? d.jain_friendly ?? d.is_jain ?? type === "jain",
    );
    const allergens = list(d.allergens).map((x) => x.toLowerCase());
    if (
      (jain && !veg) ||
      (veg && (egg || allergens.some((x) => /^eggs?$/.test(x))))
    )
      throw Error("Inconsistent diet for " + id);
    if (egg && !allergens.includes("egg")) allergens.push("egg");
    const prep_minutes = integer
      .positive()
      .parse(d.prep_minutes ?? d.prep_time_min ?? d.prep_time);
    const heat = d.spice ?? d.spice_level;
    r.dishes.push({
      dish_id: id,
      restaurant_id: r.restaurant_id,
      name: title.parse(d.name),
      price: integer.positive().parse(d.price ?? d.price_inr),
      veg,
      jain,
      egg,
      allergens,
      spice: integer
        .max(5)
        .parse(
          { none: 0, mild: 1, medium: 2, hot: 3, spicy: 3 }[
            String(heat).toLowerCase()
          ] ?? heat,
        ),
      rating: number.max(5).parse(d.rating ?? r.rating),
      prep_minutes,
      eta: prep_minutes + Math.ceil(r.distance_km * 3),
    });
  }
  if (!seen.size || [...all.values()].some((r) => !r.dishes.length))
    throw Error("Missing menu data");
  return [...all.values()];
}
// Optional private PostgreSQL catalogue. The original organizer dataset and intents
// never need to be committed to the public repository.
export async function loadDatabaseCatalogue(db) {
  const rows = await db
    .prepare(
      "SELECT restaurant_id,payload FROM twiggy_private.catalogue_v1 ORDER BY restaurant_id",
    )
    .all();
  if (rows.length !== 120)
    throw Error("Incomplete organizer catalogue: expected 120 restaurants");
  const raw = rows.map(({ restaurant_id, payload }) => {
    const parsed = typeof payload === "string" ? JSON.parse(payload) : payload;
    if (parsed.restaurant?.id !== restaurant_id || parsed.dishes?.length !== 25)
      throw Error("Invalid stored catalogue row " + restaurant_id);
    return parsed;
  });
  const normalized = normalizeCatalogue(
    raw.map((x) => x.restaurant),
    raw.flatMap((x) => x.dishes),
  );
  if (normalized.flatMap((r) => r.dishes).length !== 3000)
    throw Error("Incomplete organizer catalogue");
  return normalized;
}
export const source = process.env.TWIGGY_DATA
  ? "imported"
  : process.env.TWIGGY_CATALOGUE_DB === "1"
    ? "organizer-db"
    : "synthetic";
export const restaurants =
  source === "imported"
    ? loadCatalogue(process.env.TWIGGY_DATA)
    : source === "organizer-db"
      ? await loadDatabaseCatalogue((await import("./db.js")).db)
      : (await import("./fixtures.js")).restaurants;
export const cities = [...new Set(restaurants.map((r) => r.city))];
