-- Signing in with Google or Clever, and bringing people in from them.

-- How somebody proved who they are before the two-step code was asked for.
ALTER TABLE account_tokens ADD COLUMN via TEXT NOT NULL DEFAULT 'password' CHECK (via IN ('password', 'google', 'clever'));

-- Set when an administrator removed someone by hand. A roster update never
-- brings that person back; an administrator can, by inviting them.
ALTER TABLE memberships ADD COLUMN removed_by TEXT;
UPDATE memberships SET removed_by = 'An administrator' WHERE status = 'removed';

-- True once a roster update has seen this person on the provider's list. Only
-- they can "leave" when the list no longer has them. Somebody who only signs
-- in with Google, but was added by hand, is never removed by a list.
ALTER TABLE identities ADD COLUMN on_roster BOOLEAN NOT NULL DEFAULT false;
