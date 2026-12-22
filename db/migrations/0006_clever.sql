-- Signing in with Clever, and bringing people in from it.

-- Clever doesn't check that an email address is really somebody's. When its
-- list names an account that is already in use, the link waits here until that
-- person has typed their RealPass password once. Google does check, so its
-- links are always confirmed.
ALTER TABLE identities ADD COLUMN confirmed BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX identities_subject ON identities (provider, subject);

-- Someone opens RealPass from Clever's own page, which doesn't say which
-- RealPass school. Asked only after Clever confirmed who they are. IDs only.
CREATE FUNCTION schools_by_identity(p_provider text, p_subject text) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.school_id FROM identities i
    JOIN memberships m ON m.school_id = i.school_id AND m.user_id = i.user_id AND m.status = 'active'
   WHERE i.provider = p_provider AND i.subject = p_subject
$$;

-- Not linked anywhere yet: which RealPass schools belong to these Clever schools?
CREATE FUNCTION schools_by_connection(p_provider text, p_places text[]) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.school_id FROM connections c WHERE c.provider = p_provider AND c.settings_json ->> 'school' = ANY (p_places)
$$;

REVOKE EXECUTE ON FUNCTION schools_by_identity(text, text), schools_by_connection(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION schools_by_identity(text, text), schools_by_connection(text, text[]) TO realpass_app;
