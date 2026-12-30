# Keeping schools apart

The most important promise HallTempo makes: **nobody at one school can see or change anything of another.** It rests on four layers. Each one alone should be enough; together, one mistake isn't a leak.

## The four layers

**1. The school comes from the session.** After signing in, the server knows the school from its own records. A school in the address, a header or the request is ignored. (Before signing in, a person types a code. It only says which door to knock on.)

**2. The database shows only one school.** Every request runs inside `inSchool(db, schoolId, …)`, which tells PostgreSQL the school. Row-level security then filters every read and refuses every write for another one, **even when a query forgets to ask**:

```sql
CREATE POLICY own_school ON passes
  USING      (school_id = current_school())
  WITH CHECK (school_id = current_school());
```

The setting ends with the transaction, so the next request on the same connection starts with nothing.

**3. Links include the school.** A pass points at `(school_id, student_id)`, not just `student_id`. Pointing at another school's student is impossible.

**4. The app isn't powerful enough.** It connects as a user that can't switch row-level security off, change tables or act as the owner.

## Where to be careful

| Risk | What prevents it |
|---|---|
| Names of one school in shared memory while another's request runs | The rules use shared lookup tables. `compute()` fills and uses them without a pause, and refuses code that waits |
| Two servers, or two people, saving at once | One change at a time per school (`lockSchool`) |
| Questions before the school is known | A handful of database functions, each needing a public code, an unguessable secret, or an account that Clever just confirmed |
| Errors that reveal something | Another school's record gives "not found", the same as one that doesn't exist |
| The same person at two schools | Two separate accounts. A reset or lock at one doesn't touch the other |
| Backups | One file for the whole database, encrypted. One school's data can be exported alone: `npm run school:export` |
| Google | Each school has its own connection, its own permission (encrypted for that school) and its own domains |
| Clever | Its one key opens a whole district. Whoever connects must be staff at that school in Clever or run the district, checked again for every choice; every record must name the right district; the key is never saved |
| The cookies | One browser is signed in to one school at a time |

What the four layers do **not** protect against: someone with the database owner's password, or full control of the server. That person can read every school. Keep those keys few and safe.

## How it is tested

| Test | What it tries |
|---|---|
| `tests/unit/isolation.test.mjs` | Every table, directly in the database as the app's user: read, change, delete and add rows of another school; forget to choose a school; switch the protection off; 120 overlapping requests for two schools |
| `tests/unit/access.test.mjs` | Every API address as an administrator of school A with school B's ids and school B's code in the request. Afterwards **every row** of school B is compared: nothing may have changed, and no answer may contain its data |
| `tests/unit/security.test.mjs`, `backend.test.mjs` | Demo sessions and real schools; two schools at the same moment |
| `tests/e2e/schools.cjs` | In real browsers |

A new table without protection fails `isolation.test.mjs`. A new address nobody listed fails `access.test.mjs`.

These tests were written by the same people as the code. They show that these attempts fail, not that no other exists.

## Adding a table

See *Changing it* in [database.md](database.md). In short: `school_id`, row-level security, links that include the school.
