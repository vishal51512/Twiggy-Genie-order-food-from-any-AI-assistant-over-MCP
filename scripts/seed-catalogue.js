import { readRows, normalizeCatalogue } from "../catalogue.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { db, transaction } from "../db.js";
const dir = process.argv[2];
if (!dir || !process.env.TWIGGY_DATA)
  throw Error("Set TWIGGY_DATA to the supplied dataset directory.");
const restaurants = readRows(join(dir, "restaurants.json"), "restaurants");
const dishes = readRows(join(dir, "dishes.json"), "dishes");
const normalized = normalizeCatalogue(restaurants, dishes);
if (normalized.length !== 120 || dishes.length !== 3000)
  throw Error("Wrong dataset size");
// The local admin seeds only the dedicated catalogue table, never users, carts or orders.
await db.exec(
  readFileSync(
    new URL("../docs/catalogue-schema.sql", import.meta.url),
    "utf8",
  ),
);
await transaction(async () => {
  for (const r of restaurants) {
    const { description, ...restaurant } = r; // omit untrusted descriptions entirely
    const menu = dishes.filter((d) => d.restaurant_id === r.id);
    if (menu.length !== 25) throw Error("Wrong menu size");
    await db
      .prepare(
        "INSERT INTO twiggy_private.catalogue_v1(restaurant_id,payload) VALUES (?,?::jsonb) ON CONFLICT(restaurant_id) DO UPDATE SET payload=excluded.payload",
      )
      .run(r.id, JSON.stringify({ restaurant, dishes: menu }));
  }
});
console.log(
  "Seeded catalogue metadata only, no credentials or evaluation intents.",
);
process.exit(0);
