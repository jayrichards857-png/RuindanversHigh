-- Doorway sensors and edge gateways: health, test mode, new keys, first
-- sign-up, and a memory of what was already received.

ALTER TABLE devices ADD CONSTRAINT devices_school_id UNIQUE (school_id, id);

ALTER TABLE devices
  -- counter: an anonymous, non-imaging doorway sensor (bathrooms).
  -- gateway: the box at the school that watches permitted areas. Never bathrooms.
  ADD COLUMN kind            TEXT NOT NULL DEFAULT 'counter' CHECK (kind IN ('counter', 'gateway')),
  -- A device in test mode can never change a live count.
  ADD COLUMN mode            TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'test')),
  -- After a new key is made, the old one keeps working for a short while.
  ADD COLUMN old_token_hash  TEXT UNIQUE,
  ADD COLUMN old_token_until BIGINT,
  ADD COLUMN heartbeat_at    BIGINT,
  -- Numbers about the device itself (queue, load, versions). Never pictures or people.
  ADD COLUMN health_json     JSONB,
  ADD COLUMN config_applied  INTEGER;

-- A code that a gateway swaps for its own key, once. Nobody ever sees the key.
CREATE TABLE device_enrollments (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  device_id  TEXT NOT NULL,
  code_hash  TEXT NOT NULL UNIQUE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at    BIGINT,
  FOREIGN KEY (school_id, device_id) REFERENCES devices (school_id, id) ON DELETE CASCADE
);
CREATE INDEX device_enrollments_school ON device_enrollments (school_id);

-- Every event already received, so a repeated message changes nothing.
CREATE TABLE device_events (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL,
  event_id    TEXT NOT NULL,
  received_at BIGINT NOT NULL,
  PRIMARY KEY (school_id, device_id, event_id),
  FOREIGN KEY (school_id, device_id) REFERENCES devices (school_id, id) ON DELETE CASCADE
);
CREATE INDEX device_events_time ON device_events (school_id, received_at);

-- What devices in test mode sent. Nothing live reads this table.
CREATE TABLE test_events (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL,
  received_at BIGINT NOT NULL,
  at          BIGINT NOT NULL,
  type        TEXT NOT NULL,
  zone_id     TEXT NOT NULL,
  data_json   JSONB NOT NULL,
  FOREIGN KEY (school_id, device_id) REFERENCES devices (school_id, id) ON DELETE CASCADE
);
CREATE INDEX test_events_school ON test_events (school_id, id DESC);

-- A crossing that arrives after its day is over has no "number inside" to go with it.
ALTER TABLE occupancy_events ALTER COLUMN occupancy_after DROP NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['device_enrollments', 'device_events', 'test_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_school ON %I TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()))', t);
  END LOOP;
END $$;

-- Which school does this secret link or key belong to?
CREATE OR REPLACE FUNCTION school_by_token(p_kind text, p_hash text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'invitation' THEN (SELECT school_id FROM invitations    WHERE token_hash = p_hash)
    WHEN 'device'     THEN (SELECT school_id FROM devices        WHERE token_hash = p_hash OR old_token_hash = p_hash)
    WHEN 'account'    THEN (SELECT school_id FROM account_tokens WHERE token_hash = p_hash)
    WHEN 'enrollment' THEN (SELECT school_id FROM device_enrollments WHERE code_hash = p_hash)
  END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON device_enrollments, device_events, test_events TO realpass_app;
