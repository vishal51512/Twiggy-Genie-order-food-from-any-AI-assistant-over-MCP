CREATE TABLE IF NOT EXISTS twiggy_private.catalogue_v1 (
  restaurant_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  CHECK (jsonb_typeof(payload) = 'object')
);
REVOKE ALL ON twiggy_private.catalogue_v1 FROM PUBLIC;
-- Production DB administrator grants SELECT only to the app's dedicated runtime role.
