-- Additive migration for the existing managed Twiggy PostgreSQL deployment.
CREATE TABLE IF NOT EXISTS twiggy_private.request_limits (
  bucket TEXT PRIMARY KEY, window_start BIGINT NOT NULL, hits INTEGER NOT NULL CHECK(hits > 0)
);
CREATE INDEX IF NOT EXISTS twiggy_rate_window ON twiggy_private.request_limits(window_start);
CREATE INDEX IF NOT EXISTS twiggy_sessions_user ON twiggy_private.sessions(user_id);
REVOKE ALL ON twiggy_private.request_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON twiggy_private.request_limits TO twiggy_runtime;
ALTER TABLE twiggy_private.request_limits ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='twiggy_private'
      AND tablename='request_limits' AND policyname='runtime_request_limits'
  ) THEN
    CREATE POLICY runtime_request_limits ON twiggy_private.request_limits
      FOR ALL TO twiggy_runtime USING (true) WITH CHECK (true);
  END IF;
END $$;
