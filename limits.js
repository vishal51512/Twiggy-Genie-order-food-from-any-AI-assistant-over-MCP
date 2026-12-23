import { db } from "./db.js";
import { createHash } from "node:crypto";
const key = (name, subject) =>
  name + ":" + createHash("sha256").update(String(subject)).digest("hex");
// Atomic fixed-window quota shared by every deployment instance.
export async function consumeLimit(
  name,
  subject,
  limit,
  now = Date.now(),
  period = 60000,
) {
  const window = Math.floor(now / period) * period;
  const row = await db
    .prepare(
      `
    INSERT INTO twiggy_private.request_limits AS old(bucket,window_start,hits)
    VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET
      window_start=excluded.window_start,
      hits=CASE WHEN old.window_start < excluded.window_start THEN 1 ELSE old.hits+1 END
    WHERE old.window_start < excluded.window_start
       OR (old.window_start=excluded.window_start AND old.hits < ?)
    RETURNING hits
  `,
    )
    .get(key(name, subject), window, limit);
  return Boolean(row);
}
export function sharedLimit(name, subject, limit) {
  return async (req, res, next) => {
    if (!(await consumeLimit(name, subject(req), limit))) {
      res.set("Retry-After", "60");
      return res
        .status(429)
        .json({ error: "Too many requests. Please wait a minute." });
    }
    next();
  };
}
// Serverless functions have no long-lived timer. One incoming request claims
// maintenance each ten minutes. Cleanup is limited to expired ephemeral state.
export async function maintainExpired(now = Date.now()) {
  if (!(await consumeLimit("maintenance", "global", 1, now, 600000))) return;
  await db
    .prepare("DELETE FROM twiggy_private.sessions WHERE expires<=?")
    .run(now);
  await db
    .prepare("DELETE FROM twiggy_private.invites WHERE expires<=?")
    .run(now);
  await db
    .prepare("DELETE FROM twiggy_private.google_flows WHERE expires<=?")
    .run(now);
  await db
    .prepare(
      "DELETE FROM twiggy_private.chat_state WHERE expires<=? AND busy_until<=?",
    )
    .run(now, now);
  await db
    .prepare("DELETE FROM twiggy_private.request_limits WHERE window_start<?")
    .run(now - 86400000);
}
