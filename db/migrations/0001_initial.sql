-- RealPass database, first version for PostgreSQL.
--
-- Rules for this folder: files run in name order, once each, by
-- `npm run db:migrate`. Never edit a file that has shipped. Add a new one.
--
-- Two roles use this database:
--   the owner          runs migrations and backups. The app never uses it.
--   realpass_app       what the running app may do. Granted line by line at the end.
--
-- Times are milliseconds since 1970 (UTC), the same numbers the app uses.

-- ---------------------------------------------------------------------------
-- Schools and people
-- ---------------------------------------------------------------------------

CREATE TABLE schools (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  is_demo        BOOLEAN NOT NULL DEFAULT false,
  sim_mode       TEXT NOT NULL CHECK (sim_mode IN ('simulated', 'hardware')),
  directory_json JSONB NOT NULL,          -- building, floors, bathrooms, cameras
  roster_rev     BIGINT NOT NULL DEFAULT 1, -- goes up whenever a teacher or student changes
  created_at     BIGINT NOT NULL
);

-- An account belongs to ONE school. Someone who works at two schools has two
-- accounts, so nothing one school does (a password reset, a lockout) can
-- reach into another.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  school_id     TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  email         TEXT CHECK (email = lower(email)),
  name          TEXT NOT NULL,
  password_hash TEXT,
  is_demo       BOOLEAN NOT NULL DEFAULT false,
  created_at    BIGINT NOT NULL,
  UNIQUE (school_id, id),
  UNIQUE (school_id, email)
);

CREATE TABLE teachers (
  school_id    TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  seq          BIGINT GENERATED ALWAYS AS IDENTITY,
  name         TEXT NOT NULL,
  display_name TEXT NOT NULL,
  subject      TEXT NOT NULL,
  room         TEXT NOT NULL,
  floor        INTEGER NOT NULL CHECK (floor IN (1, 2, 3)),
  PRIMARY KEY (school_id, id)
);

CREATE TABLE students (
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  first_name TEXT NOT NULL,
  last_name  TEXT NOT NULL,
  grade      INTEGER NOT NULL CHECK (grade BETWEEN 9 AND 12),
  teacher_id TEXT,
  restroom   TEXT,                        -- fictional demo students only
  PRIMARY KEY (school_id, id),
  FOREIGN KEY (school_id, teacher_id) REFERENCES teachers (school_id, id)
);

CREATE TABLE memberships (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'monitor', 'admin')),
  student_id TEXT,
  teacher_id TEXT,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at BIGINT NOT NULL,
  UNIQUE (school_id, id),
  UNIQUE (school_id, user_id),
  -- "school_id" is part of every link between records, so a record can only point at its own school.
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id),
  FOREIGN KEY (school_id, teacher_id) REFERENCES teachers (school_id, id)
);

CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,
  school_id     TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  membership_id TEXT NOT NULL,
  is_demo       BOOLEAN NOT NULL DEFAULT false,
  created_at    BIGINT NOT NULL,
  expires_at    BIGINT NOT NULL,
  last_seen_at  BIGINT NOT NULL,
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, membership_id) REFERENCES memberships (school_id, id) ON DELETE CASCADE
);
CREATE INDEX sessions_expiry ON sessions (expires_at);
CREATE INDEX sessions_user ON sessions (school_id, user_id);

CREATE TABLE invitations (
  id           TEXT PRIMARY KEY,
  school_id    TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  email        TEXT NOT NULL CHECK (email = lower(email)),
  role         TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'monitor', 'admin')),
  details_json JSONB NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_by   TEXT,
  created_at   BIGINT NOT NULL,
  expires_at   BIGINT NOT NULL,
  accepted_at  BIGINT,
  revoked_at   BIGINT
);
CREATE INDEX invitations_school ON invitations (school_id, created_at);

-- ---------------------------------------------------------------------------
-- What a school holds
-- ---------------------------------------------------------------------------

CREATE TABLE destinations (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  seq         BIGINT GENERATED ALWAYS AS IDENTITY,
  name        TEXT NOT NULL,
  short_name  TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('bathroom', 'nurse', 'office', 'library', 'counseling')),
  floor       INTEGER NOT NULL,
  location    TEXT NOT NULL,
  gender      TEXT,
  facility_id TEXT,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE school_settings (
  school_id     TEXT PRIMARY KEY REFERENCES schools (id) ON DELETE CASCADE,
  settings_json JSONB NOT NULL,
  updated_at    BIGINT NOT NULL
);

-- One row per school. "rev" goes up with every save. It tells a server whether
-- the copy it remembers is still current.
CREATE TABLE school_runtime (
  school_id  TEXT PRIMARY KEY REFERENCES schools (id) ON DELETE CASCADE,
  rev        BIGINT NOT NULL,
  meta_json  JSONB NOT NULL,
  sim_json   JSONB NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE passes (
  school_id      TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id             TEXT NOT NULL,
  seq            BIGINT GENERATED ALWAYS AS IDENTITY,
  student_id     TEXT NOT NULL,
  teacher_id     TEXT NOT NULL,
  destination_id TEXT NOT NULL,
  status         TEXT NOT NULL,
  requested_at   BIGINT NOT NULL,
  updated_at     BIGINT NOT NULL,
  data_json      JSONB NOT NULL,
  PRIMARY KEY (school_id, id),
  FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, teacher_id) REFERENCES teachers (school_id, id),
  FOREIGN KEY (school_id, destination_id) REFERENCES destinations (school_id, id)
);
CREATE INDEX passes_school_time ON passes (school_id, requested_at);
CREATE INDEX passes_school_student ON passes (school_id, student_id);

CREATE TABLE alerts (
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  alert_key  TEXT NOT NULL,
  type       TEXT NOT NULL,
  status     TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  data_json  JSONB NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX alerts_school_updated ON alerts (school_id, updated_at);

CREATE TABLE announcements (
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  audience   TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  data_json  JSONB NOT NULL,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE activity_events (
  school_id TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id        TEXT NOT NULL,
  seq       BIGINT GENERATED ALWAYS AS IDENTITY,
  at        BIGINT NOT NULL,
  kind      TEXT NOT NULL,
  data_json JSONB NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX activity_school_time ON activity_events (school_id, at);

CREATE TABLE student_exceptions (
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  student_id TEXT NOT NULL,
  data_json  JSONB NOT NULL,
  PRIMARY KEY (school_id, id),
  FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id) ON DELETE CASCADE
);

CREATE TABLE chat_messages (
  school_id TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id        TEXT NOT NULL,
  seq       BIGINT GENERATED ALWAYS AS IDENTITY,
  at        BIGINT NOT NULL,
  author    TEXT NOT NULL,
  data_json JSONB NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX chat_school_time ON chat_messages (school_id, at);

CREATE TABLE coverage (
  school_id  TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL,
  data_json  JSONB NOT NULL,
  PRIMARY KEY (school_id, teacher_id),
  FOREIGN KEY (school_id, teacher_id) REFERENCES teachers (school_id, id) ON DELETE CASCADE
);

-- Anonymous: a direction and a time. There is nowhere to put a person.
CREATE TABLE occupancy_events (
  school_id       TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id              TEXT NOT NULL,
  facility_id     TEXT NOT NULL,
  at              BIGINT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('entry', 'exit', 'correction')),
  occupancy_after INTEGER NOT NULL,
  source          TEXT NOT NULL CHECK (source IN ('simulated', 'hardware', 'staff')),
  PRIMARY KEY (school_id, id)
);
CREATE INDEX occupancy_school_time ON occupancy_events (school_id, at);

-- What one person has read and opened.
CREATE TABLE user_state (
  school_id  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  data_json  JSONB NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (school_id, user_id),
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE
);

CREATE TABLE devices (
  id                TEXT PRIMARY KEY,
  school_id         TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  token_hash        TEXT NOT NULL UNIQUE,
  facility_ids_json JSONB NOT NULL,
  created_by        TEXT,
  created_at        BIGINT NOT NULL,
  last_seen_at      BIGINT,
  revoked_at        BIGINT
);
CREATE INDEX devices_school ON devices (school_id);

-- ---------------------------------------------------------------------------
-- Sign-in limits (src/server/limits.ts). Keys are hashed: no email or address is kept.
-- ---------------------------------------------------------------------------

CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL,
  window_start BIGINT NOT NULL,
  expires_at   BIGINT NOT NULL
);
CREATE INDEX rate_limits_expiry ON rate_limits (expires_at);

CREATE TABLE known_browsers (
  token_hash TEXT NOT NULL,
  school_id  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (token_hash, user_id),
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE
);
CREATE INDEX known_browsers_expiry ON known_browsers (expires_at);

-- ---------------------------------------------------------------------------
-- Histories. They can be added to, never edited, and not deleted early.
-- ---------------------------------------------------------------------------

CREATE TABLE audit_events (
  school_id TEXT NOT NULL REFERENCES schools (id),
  id        TEXT NOT NULL,
  seq       BIGINT GENERATED ALWAYS AS IDENTITY,
  at        BIGINT NOT NULL,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  target    TEXT NOT NULL,
  data_json JSONB NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX audit_school_time ON audit_events (school_id, at DESC, seq DESC);

CREATE TABLE access_events (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools (id),
  at        BIGINT NOT NULL,
  type      TEXT NOT NULL,
  actor     TEXT NOT NULL,
  target    TEXT NOT NULL,
  detail    TEXT,
  network   TEXT
);
CREATE INDEX access_school ON access_events (school_id, id);

-- 364 days: a year, the shortest time a school can choose, with room for time zones.
CREATE FUNCTION history_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.at < (extract(epoch FROM now()) - 364 * 86400) * 1000
       OR (TG_TABLE_NAME = 'audit_events' AND EXISTS (SELECT 1 FROM schools s WHERE s.id = OLD.school_id AND s.is_demo)) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'The history cannot be deleted before its retention period ends';
  END IF;
  RAISE EXCEPTION 'The history cannot be edited';
END $$;

CREATE TRIGGER no_edit BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER no_edit BEFORE UPDATE OR DELETE ON access_events FOR EACH ROW EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION history_is_permanent();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON access_events FOR EACH STATEMENT EXECUTE FUNCTION history_is_permanent();

-- ---------------------------------------------------------------------------
-- Keeping schools apart (row-level security)
--
-- Every request says which school it is for: set_config('app.school_id', ...),
-- in src/server/db.ts, from the signed-in session and never from the request.
-- From then on PostgreSQL only shows and accepts rows of that school. A query
-- that forgets "WHERE school_id = ..." gets that school's rows, not everyone's.
-- A query with no school set gets nothing.
-- ---------------------------------------------------------------------------

CREATE FUNCTION current_school() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.school_id', true), '')
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'teachers', 'students', 'memberships', 'sessions', 'invitations', 'destinations', 'school_settings',
    'school_runtime', 'passes', 'alerts', 'announcements', 'activity_events', 'student_exceptions', 'chat_messages', 'coverage',
    'occupancy_events', 'user_state', 'devices', 'known_browsers', 'audit_events', 'access_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_school ON %I TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()))', t);
  END LOOP;
END $$;

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_school ON schools TO realpass_app USING (id = (SELECT current_school())) WITH CHECK (id = (SELECT current_school()));

-- ---------------------------------------------------------------------------
-- The few questions the app must ask BEFORE it knows the school. Each runs as
-- the owner, answers one narrow question, and needs either a school code
-- (public) or a secret nobody can guess.
-- ---------------------------------------------------------------------------

CREATE FUNCTION school_by_code(p_code text) RETURNS TABLE (id text, code text, name text, is_demo boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.code, s.name, s.is_demo FROM schools s WHERE s.code = upper(trim(p_code))
$$;

-- Which school does this secret link or key belong to?
CREATE FUNCTION school_by_token(p_kind text, p_hash text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'invitation' THEN (SELECT school_id FROM invitations WHERE token_hash = p_hash)
    WHEN 'device'     THEN (SELECT school_id FROM devices     WHERE token_hash = p_hash)
  END
$$;

-- Who is signed in with this session token? Removed people never are.
CREATE FUNCTION session_by_token(p_hash text) RETURNS TABLE (
  token_hash text, school_id text, code text, school_name text, school_demo boolean, is_demo boolean, created_at bigint, expires_at bigint, last_seen_at bigint,
  user_id text, user_name text, email text, membership_id text, role text, student_id text, teacher_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.token_hash, s.school_id, sc.code, sc.name, sc.is_demo, s.is_demo, s.created_at, s.expires_at, s.last_seen_at,
         u.id, u.name, u.email, m.id, m.role, m.student_id, m.teacher_id
    FROM sessions s
    JOIN schools sc ON sc.id = s.school_id
    JOIN memberships m ON m.id = s.membership_id AND m.school_id = s.school_id AND m.status = 'active'
    JOIN users u ON u.id = s.user_id AND u.school_id = s.school_id
   WHERE s.token_hash = p_hash
$$;

-- For housekeeping that visits every school in turn (src/server/maintenance.ts). IDs only.
CREATE FUNCTION all_school_ids() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT id FROM schools ORDER BY id $$;

-- The app has no permission to delete history itself. It can only ask for old
-- entries of the current school to go, and the trigger above still applies.
CREATE FUNCTION purge_history(p_audit_before bigint, p_access_before bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM audit_events WHERE school_id = current_school() AND at < least(p_audit_before, ((extract(epoch FROM now()) - 364 * 86400) * 1000)::bigint);
  DELETE FROM access_events WHERE school_id = current_school() AND at < least(p_access_before, ((extract(epoch FROM now()) - 364 * 86400) * 1000)::bigint);
$$;

CREATE FUNCTION clear_demo_history() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM audit_events a USING schools s WHERE a.school_id = current_school() AND s.id = a.school_id AND s.is_demo
$$;

-- ---------------------------------------------------------------------------
-- What the running app may do. Anything not listed is refused.
-- ---------------------------------------------------------------------------

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO realpass_app;
GRANT EXECUTE ON FUNCTION current_school(), school_by_code(text), school_by_token(text, text), session_by_token(text), all_school_ids(), purge_history(bigint, bigint), clear_demo_history() TO realpass_app;

GRANT SELECT ON schema_migrations TO realpass_app;
GRANT SELECT, INSERT ON schools TO realpass_app;
GRANT UPDATE (name, roster_rev) ON schools TO realpass_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, rate_limits, known_browsers, students, passes, alerts, announcements, activity_events,
  student_exceptions, chat_messages, coverage, occupancy_events, user_state, users TO realpass_app;
GRANT SELECT, INSERT, UPDATE ON teachers, memberships, invitations, destinations, devices, school_settings, school_runtime TO realpass_app;
GRANT SELECT, INSERT ON audit_events, access_events TO realpass_app;
