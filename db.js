import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import pg from "pg";

const storage = new AsyncLocalStorage();
// Explicitly disposable runs must never use inherited database credentials.
const url =
  process.env.DB === ":memory:"
    ? undefined
    : (process.env.DATABASE_URL || process.env.POSTGRES_URL)?.trim();
if (process.env.VERCEL && !url)
  throw Error(
    "Set the server-side PostgreSQL connection in Vercel before starting Twiggy.",
  );
export const databaseMode = url ? "supabase-postgres" : "local-postgres";
const schema = await readFile(
  new URL("./db/schema.sql", import.meta.url),
  "utf8",
);
let pool, embedded;
if (url) {
  const connection = new URL(url);
  if (!["postgres:", "postgresql:"].includes(connection.protocol))
    throw Error("DATABASE_URL must be a PostgreSQL connection string");
  for (const option of ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey"])
    connection.searchParams.delete(option);
  const ca = process.env.SUPABASE_CA_CERT?.replaceAll("\\n", "\n");
  pool = new pg.Pool({
    connectionString: connection.href,
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 5,
    connectionTimeoutMillis: 5000,
    query_timeout: 10000,
  });
  pool.on("error", () =>
    console.error("Twiggy PostgreSQL pool lost an idle connection"),
  );
  const client = await pool.connect();
  try {
    if (process.env.TWIGGY_SCHEMA_MANAGED === "1") {
      await client.query("SELECT 1 FROM twiggy_private.chat_state LIMIT 0");
      await client.query("SELECT 1 FROM twiggy_private.request_limits LIMIT 0");
    } else {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(71645216)");
      await client.query(schema);
      await client.query("COMMIT");
    }
  } catch {
    await client.query("ROLLBACK").catch(() => {});
    throw Error(
      "Unable to initialize Twiggy PostgreSQL schema. Check the connection, certificate, and schema permissions.",
    );
  } finally {
    client.release();
  }
} else {
  const { PGlite } = await import("@electric-sql/pglite");
  const path = process.env.DB;
  embedded =
    path === ":memory:" ? new PGlite() : new PGlite(path || "twiggy-pgdata");
  await embedded.exec(schema);
}

export async function transaction(fn) {
  if (storage.getStore()) return fn();
  if (embedded) return embedded.transaction((tx) => storage.run(tx, fn));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await storage.run(client, fn);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
const engine = () => storage.getStore() || pool || embedded;
export const db = {
  prepare(text) {
    // Only fixed application query strings reach this adapter. Values are bound separately.
    let index = 0;
    const sql = text.replaceAll("?", () => "$" + ++index);
    const call = (parameters) => engine().query(sql, parameters);
    return {
      get: async (...values) => (await call(values)).rows[0],
      all: async (...values) => (await call(values)).rows,
      run: (...values) => call(values),
    };
  },
  async exec(sql) {
    const active = engine();
    return active.exec ? active.exec(sql) : active.query(sql);
  },
};
