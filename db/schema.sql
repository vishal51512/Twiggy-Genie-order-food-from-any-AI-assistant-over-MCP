CREATE SCHEMA IF NOT EXISTS twiggy_private;
REVOKE ALL ON SCHEMA twiggy_private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS twiggy_private.users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, profile TEXT NOT NULL,
  cart TEXT NOT NULL DEFAULT '{}', preview TEXT
);
ALTER TABLE twiggy_private.users ADD COLUMN IF NOT EXISTS preferences_set BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS twiggy_private.sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES twiggy_private.users(id) ON DELETE CASCADE, expires BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS twiggy_private.orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES twiggy_private.users(id) ON DELETE CASCADE,
  placed BIGINT NOT NULL, status TEXT NOT NULL, receipt TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY
);
CREATE TABLE IF NOT EXISTS twiggy_private.invites (
  code TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE REFERENCES twiggy_private.users(id) ON DELETE CASCADE,
  restaurant TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS twiggy_private.google_accounts (
  sub TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES twiggy_private.users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS twiggy_private.google_flows (
  state TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS twiggy_order_history ON twiggy_private.orders(user_id,placed DESC,seq DESC);
CREATE INDEX IF NOT EXISTS twiggy_session_expiry ON twiggy_private.sessions(expires);
CREATE TABLE IF NOT EXISTS twiggy_private.chat_state (
  user_id TEXT PRIMARY KEY REFERENCES twiggy_private.users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  expires BIGINT NOT NULL,
  busy_until BIGINT NOT NULL,
  lease_id TEXT NOT NULL
);
-- Shared request counters; no tokens, messages, or raw IP addresses are stored.
CREATE TABLE IF NOT EXISTS twiggy_private.request_limits (
  bucket TEXT PRIMARY KEY, window_start BIGINT NOT NULL, hits INTEGER NOT NULL CHECK(hits > 0)
);
CREATE INDEX IF NOT EXISTS twiggy_rate_window ON twiggy_private.request_limits(window_start);
CREATE INDEX IF NOT EXISTS twiggy_sessions_user ON twiggy_private.sessions(user_id);
