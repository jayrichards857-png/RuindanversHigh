-- Adding many people at once: from a file, Google Workspace or Clever.
-- People who were added have an account right away, without a password. They
-- "join" when they first get in, by a link or through Google or Clever.

ALTER TABLE users ADD COLUMN joined_at BIGINT; -- NULL = was added but has never been in
UPDATE users SET joined_at = created_at WHERE password_hash IS NOT NULL OR is_demo;

-- An invitation for someone who already has an account points at it.
ALTER TABLE invitations
  ADD COLUMN user_id TEXT,
  ADD FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE;
CREATE INDEX invitations_user ON invitations (school_id, user_id);

-- A school's own link to Google Workspace or Clever.
CREATE TABLE connections (
  school_id     TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  provider      TEXT NOT NULL CHECK (provider IN ('google', 'clever')),
  settings_json JSONB NOT NULL DEFAULT '{}',  -- the school's domain or district, who to bring in, sign-in on or off
  refresh_token TEXT,                         -- encrypted (src/server/secrets.ts)
  account       TEXT NOT NULL,                -- which account at the provider allowed it
  connected_by  TEXT NOT NULL,
  connected_at  BIGINT NOT NULL,
  problem       TEXT,                         -- in plain words, when it stopped working
  PRIMARY KEY (school_id, provider)
);

-- "This Google or Clever account is this person." The provider's own lasting
-- id, never the email: an email can be given to somebody else later.
CREATE TABLE identities (
  school_id  TEXT NOT NULL,
  provider   TEXT NOT NULL CHECK (provider IN ('google', 'clever')),
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (school_id, provider, subject),
  UNIQUE (school_id, provider, user_id),
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE
);

-- What each roster update did, for administrators.
CREATE TABLE sync_runs (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  source      TEXT NOT NULL CHECK (source IN ('file', 'google', 'clever')),
  started_at  BIGINT NOT NULL,
  finished_at BIGINT,
  ok          BOOLEAN,
  by          TEXT NOT NULL,                  -- an administrator's name, or "Automatic"
  result_json JSONB NOT NULL DEFAULT '{}'     -- counts, and what went wrong in plain words
);
CREATE INDEX sync_runs_school ON sync_runs (school_id, id DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['connections', 'identities', 'sync_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_school ON %I TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO realpass_app', t);
  END LOOP;
END $$;
