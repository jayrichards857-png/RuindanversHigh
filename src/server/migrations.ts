/**
 * Database migrations, applied in order and recorded in schema_migrations.
 * Run them with `npm run db:migrate` (the server also applies pending ones
 * when it first opens the database). Never edit a migration that has shipped:
 * add a new one.
 *
 * Every table that holds school records has a school_id column, and every
 * query in src/server/repo.ts filters on it. That is the tenant boundary.
 */
export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: "001_initial",
    sql: `
CREATE TABLE schools (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  sim_mode TEXT NOT NULL CHECK (sim_mode IN ('simulated', 'hardware')),
  directory_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  student_id TEXT,
  teacher_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at INTEGER NOT NULL,
  UNIQUE (school_id, user_id)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  membership_id TEXT NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  details_json TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX invitations_school ON invitations (school_id);

CREATE TABLE teachers (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  room TEXT NOT NULL,
  floor INTEGER NOT NULL CHECK (floor IN (1, 2, 3)),
  PRIMARY KEY (school_id, id)
);

CREATE TABLE students (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  grade INTEGER NOT NULL CHECK (grade BETWEEN 9 AND 12),
  teacher_id TEXT NOT NULL,
  restroom TEXT,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE destinations (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bathroom', 'nurse', 'office', 'library', 'counseling')),
  floor INTEGER NOT NULL,
  location TEXT NOT NULL,
  gender TEXT,
  facility_id TEXT,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE school_settings (
  school_id TEXT PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE school_runtime (
  school_id TEXT PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  meta_json TEXT NOT NULL,
  sim_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE passes (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  destination_id TEXT NOT NULL,
  status TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX passes_school_time ON passes (school_id, requested_at);
CREATE INDEX passes_school_student ON passes (school_id, student_id);

CREATE TABLE alerts (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  alert_key TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX alerts_school_updated ON alerts (school_id, updated_at);

CREATE TABLE announcements (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  audience TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE audit_events (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX audit_school_time ON audit_events (school_id, at);

CREATE TABLE activity_events (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX activity_school_time ON activity_events (school_id, at);

CREATE TABLE student_exceptions (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);

CREATE TABLE chat_messages (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  author TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);
CREATE INDEX chat_school_time ON chat_messages (school_id, at);

CREATE TABLE coverage (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (school_id, teacher_id)
);

CREATE TABLE occupancy_events (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  facility_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('entry', 'exit', 'correction')),
  occupancy_after INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('simulated', 'hardware', 'staff')),
  PRIMARY KEY (school_id, id)
);
CREATE INDEX occupancy_school_time ON occupancy_events (school_id, at);

CREATE TABLE user_state (
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (school_id, user_id)
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  facility_ids_json TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX devices_school ON devices (school_id);
`,
  },
  {
    // Sign-in limits (src/server/limits.ts). Keys and tokens are stored hashed.
    id: "002_sign_in_limits",
    sql: `
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX rate_limits_expiry ON rate_limits (expires_at);

CREATE TABLE known_browsers (
  token_hash TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (token_hash, user_id)
);
CREATE INDEX known_browsers_expiry ON known_browsers (expires_at);
`,
  },
  {
    // The change history can be added to, never edited. The database itself
    // refuses, so a mistake in the app's code cannot rewrite it either.
    // Clearing is allowed for demo schools (reset) and for entries older than
    // a year, the shortest retention a school can choose (purgeExpired in
    // repo.ts applies the school's own setting). 364 days leaves room for time zones.
    id: "003_protect_change_history",
    sql: `
CREATE TRIGGER audit_events_no_edit BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'The change history cannot be edited');
END;

CREATE TRIGGER audit_events_no_replace BEFORE INSERT ON audit_events
WHEN EXISTS (SELECT 1 FROM audit_events WHERE school_id = NEW.school_id AND id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'A change history entry with this id already exists');
END;

CREATE TRIGGER audit_events_no_early_delete BEFORE DELETE ON audit_events
WHEN OLD.at > (CAST(strftime('%s', 'now') AS INTEGER) - 364 * 86400) * 1000
  AND NOT EXISTS (SELECT 1 FROM schools WHERE id = OLD.school_id AND is_demo = 1)
BEGIN
  SELECT RAISE(ABORT, 'The change history cannot be deleted before its retention period ends');
END;
`,
  },
  {
    // Invitations, members, device keys and sign-ins (src/server/access-log.ts).
    // Same rules as the change history: add only, no early deletion.
    id: "004_access_history",
    sql: `
CREATE TABLE access_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id TEXT NOT NULL REFERENCES schools(id),
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT,
  network TEXT
);
CREATE INDEX access_school ON access_events (school_id, id);

CREATE TRIGGER access_events_no_edit BEFORE UPDATE ON access_events
BEGIN
  SELECT RAISE(ABORT, 'The access history cannot be edited');
END;

CREATE TRIGGER access_events_no_replace BEFORE INSERT ON access_events
WHEN EXISTS (SELECT 1 FROM access_events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'An access history entry with this id already exists');
END;

CREATE TRIGGER access_events_no_early_delete BEFORE DELETE ON access_events
WHEN OLD.at > (CAST(strftime('%s', 'now') AS INTEGER) - 364 * 86400) * 1000
BEGIN
  SELECT RAISE(ABORT, 'The access history cannot be deleted before its retention period ends');
END;
`,
  },
];
