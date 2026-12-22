-- Cameras that a gateway at the school looks after, what each may do, and the
-- numbers that come back. There is no column a picture, an address or a
-- camera's password could go in. Those never leave the school.

-- What a gateway says it can run (its models and runtimes).
ALTER TABLE devices ADD COLUMN ability_json JSONB;

CREATE TABLE cameras (
  school_id     TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id            TEXT NOT NULL,
  device_id     TEXT NOT NULL,
  -- The gateway's own name for it.
  key           TEXT NOT NULL,
  name          TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('onvif', 'rtsp', 'dvr', 'encoder', 'synthetic')),
  -- Manufacturer, model, firmware, resolution, frame rate, protocols, own analytics.
  details_json  JSONB NOT NULL,
  -- Who confirmed that no bathroom, bathroom entrance or changing area is in view. Without it nothing can be switched on.
  view_ok_by    TEXT,
  view_ok_at    BIGINT,
  status        TEXT NOT NULL DEFAULT 'offline',
  status_at     BIGINT,
  registered_at BIGINT NOT NULL,
  removed_at    BIGINT,
  PRIMARY KEY (school_id, id),
  UNIQUE (school_id, device_id, key),
  FOREIGN KEY (school_id, device_id) REFERENCES devices (school_id, id) ON DELETE CASCADE
);

-- Areas and lines drawn on the gateway's own setup page. Points are fractions of the picture, 0 to 1.
CREATE TABLE camera_zones (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  camera_id   TEXT NOT NULL,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  shape       TEXT NOT NULL CHECK (shape IN ('area', 'line')),
  -- Who works out the numbers.
  run_on      TEXT NOT NULL CHECK (run_on IN ('gateway', 'camera')),
  points_json JSONB NOT NULL,
  removed_at  BIGINT,
  PRIMARY KEY (school_id, id),
  UNIQUE (school_id, camera_id, key),
  FOREIGN KEY (school_id, camera_id) REFERENCES cameras (school_id, id) ON DELETE CASCADE
);

-- What a gateway must do. A change is a new version; going back is a new version too.
CREATE TABLE camera_configs (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL,
  version     INTEGER NOT NULL CHECK (version > 0),
  config_json JSONB NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  BIGINT NOT NULL,
  note        TEXT,
  PRIMARY KEY (school_id, device_id, version),
  FOREIGN KEY (school_id, device_id) REFERENCES devices (school_id, id) ON DELETE CASCADE
);

-- The newest number for each zone. One row each, replaced all the time.
CREATE TABLE area_readings (
  school_id      TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  zone_id        TEXT NOT NULL,
  area_id        TEXT NOT NULL,
  device_id      TEXT NOT NULL,
  -- view: people in the picture right now. doors: in minus out since the count restarted. flow: only when someone last crossed.
  kind           TEXT NOT NULL CHECK (kind IN ('view', 'doors', 'flow')),
  occupancy      INTEGER NOT NULL,
  reliability    TEXT NOT NULL CHECK (reliability IN ('high', 'medium', 'low')),
  source         TEXT NOT NULL,
  at             BIGINT NOT NULL,
  -- The last time anybody was noticed, and since when it is over the area's limit.
  seen_at        BIGINT,
  crowded_since  BIGINT,
  count_day      TEXT,
  PRIMARY KEY (school_id, zone_id),
  FOREIGN KEY (school_id, zone_id) REFERENCES camera_zones (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, area_id) REFERENCES areas (school_id, id)
);

-- How many people went which way, per quarter of an hour. Nobody's path.
CREATE TABLE area_flow (
  school_id TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  zone_id   TEXT NOT NULL,
  bucket    BIGINT NOT NULL,
  area_id   TEXT NOT NULL,
  people_in  INTEGER NOT NULL,
  people_out INTEGER NOT NULL,
  PRIMARY KEY (school_id, zone_id, bucket),
  FOREIGN KEY (school_id, zone_id) REFERENCES camera_zones (school_id, id) ON DELETE CASCADE
);
CREATE INDEX area_flow_time ON area_flow (school_id, bucket);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cameras', 'camera_zones', 'camera_configs', 'area_readings', 'area_flow'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_school ON %I TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON cameras, camera_zones TO realpass_app;
GRANT SELECT, INSERT ON camera_configs TO realpass_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON area_readings, area_flow TO realpass_app;
