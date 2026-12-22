-- Accounts: two-step sign-in, one-time links, and knowing which device a session is on.

ALTER TABLE users
  ADD COLUMN password_changed_at BIGINT,
  ADD COLUMN totp_secret         TEXT,   -- encrypted (src/server/secrets.ts), never readable from the database alone
  ADD COLUMN totp_pending        TEXT,   -- the same, while someone is still setting it up
  ADD COLUMN totp_since          BIGINT, -- NULL = two-step sign-in is off
  ADD COLUMN totp_last_step      BIGINT, -- a code can never be used twice
  ADD COLUMN recovery_codes_json JSONB;  -- hashes of the unused ones

ALTER TABLE sessions
  ADD COLUMN id      TEXT NOT NULL DEFAULT gen_random_uuid()::text,  -- safe to show, unlike the token
  ADD COLUMN device  TEXT,                                           -- "Chrome on Windows"
  ADD COLUMN network TEXT,                                           -- 192.0.2.x, never the full address
  ADD COLUMN via     TEXT NOT NULL DEFAULT 'password' CHECK (via IN ('password', 'invitation', 'google', 'clever', 'demo'));
CREATE UNIQUE INDEX sessions_id ON sessions (id);
COMMENT ON COLUMN sessions.last_seen_at IS 'The last time the person did something. Screens refreshing by themselves do not count.';

-- One-time secrets that belong to an account: password reset links, and the
-- few minutes between a correct password and the two-step code.
CREATE TABLE account_tokens (
  token_hash TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('reset', 'second-step')),
  created_by TEXT NOT NULL,  -- shown to administrators: a name, "Emailed to the account", or the server command
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id) ON DELETE CASCADE
);
CREATE INDEX account_tokens_user ON account_tokens (school_id, user_id);
CREATE INDEX account_tokens_expiry ON account_tokens (expires_at);
ALTER TABLE account_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_school ON account_tokens TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()));
GRANT SELECT, INSERT, DELETE ON account_tokens TO realpass_app;

CREATE OR REPLACE FUNCTION school_by_token(p_kind text, p_hash text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'invitation' THEN (SELECT school_id FROM invitations    WHERE token_hash = p_hash)
    WHEN 'device'     THEN (SELECT school_id FROM devices        WHERE token_hash = p_hash)
    WHEN 'account'    THEN (SELECT school_id FROM account_tokens WHERE token_hash = p_hash)
  END
$$;

-- Now also says how long the school lets this role stay idle, and whether two-step sign-in is on.
DROP FUNCTION session_by_token(text);
CREATE FUNCTION session_by_token(p_hash text) RETURNS TABLE (
  token_hash text, id text, school_id text, code text, school_name text, school_demo boolean, is_demo boolean, via text,
  created_at bigint, expires_at bigint, last_seen_at bigint, sign_in_rules jsonb,
  user_id text, user_name text, email text, has_password boolean, two_step boolean,
  membership_id text, role text, student_id text, teacher_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.token_hash, s.id, s.school_id, sc.code, sc.name, sc.is_demo, s.is_demo, s.via,
         s.created_at, s.expires_at, s.last_seen_at, st.settings_json -> 'signIn',
         u.id, u.name, u.email, u.password_hash IS NOT NULL, u.totp_since IS NOT NULL,
         m.id, m.role, m.student_id, m.teacher_id
    FROM sessions s
    JOIN schools sc ON sc.id = s.school_id
    JOIN memberships m ON m.id = s.membership_id AND m.school_id = s.school_id AND m.status = 'active'
    JOIN users u ON u.id = s.user_id AND u.school_id = s.school_id
    LEFT JOIN school_settings st ON st.school_id = s.school_id
   WHERE s.token_hash = p_hash
$$;
REVOKE EXECUTE ON FUNCTION session_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION session_by_token(text) TO realpass_app;
