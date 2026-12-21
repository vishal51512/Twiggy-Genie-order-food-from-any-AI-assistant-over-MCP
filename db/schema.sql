CREATE SCHEMA IF NOT EXISTS twiggy_private;
REVOKE ALL ON SCHEMA twiggy_private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS twiggy_private.users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, profile TEXT NOT NULL,
  cart TEXT NOT NULL DEFAULT '{}', preview TEXT
);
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
