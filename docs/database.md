# Database

PostgreSQL 16. The tables are made by the files in `db/migrations`, in order, with comments that explain each choice. This page is the map. A test fails when a table is missing here.

## Who may connect

| User | Used by | May |
|---|---|---|
| **Owner** (`DATABASE_ADMIN_URL`) | Commands only: migrations, backups, making and deleting schools | Everything |
| **The app** (`DATABASE_URL`) | The running server | Read and change rows of one school at a time. It can't change tables, switch protection off, or edit or delete history |

If the app is started as the owner by mistake, `/api/health` says it isn't ready and the reason is in the log.

## Tables

Every table has `school_id` except the three in the last group.

**The school**

| Table | One row is |
|---|---|
| `schools` | A school: code, name, building, whether it is a fictional demo |
| `school_settings` | All its rules, as JSON |
| `school_runtime` | A counter that goes up with each change, and the demo simulation's state |
| `buildings`, `floors` | The school's buildings, and the floors in them |
| `destinations` | A place a pass can go to |
| `areas` | A shared place people move through: a hallway, stairs, an entrance. Never a private place |
| `teachers`, `students` | Someone in the school's records. Not a sign-in |
| `coverage` | A substitute for a class |

**Signing in**

| Table | One row is |
|---|---|
| `users` | A sign-in: email, password hash, encrypted two-step key. Belongs to one school |
| `memberships` | What that person is at the school: role, and which student or teacher record is theirs |
| `sessions` | One signed-in browser. Only a hash of the cookie |
| `known_browsers` | A browser that signed in before, so strangers' guesses don't lock its owner out |
| `account_tokens` | A reset link, or the minutes between password and two-step code. Hash only |
| `invitations` | A link to join. Hash only |
| `identities` | "This Google or Clever account is this person": the provider's lasting id, and whether it still has to be proved with a password |
| `connections` | The school's link to Google or Clever. Google's permission is stored encrypted; Clever's key isn't stored at all |
| `sync_runs` | What each update of people did |
| `devices` | A doorway sensor or a gateway: its key (hash only), whether it is in test mode, its last heartbeat |
| `device_enrollments` | A gateway's one-time sign-up code. Hash only |

**Daily use**

| Table | One row is |
|---|---|
| `passes` | A pass, from request to return |
| `alerts`, `announcements`, `chat_messages` | As the names say |
| `student_exceptions` | An accommodation or limit for one student. Sensitive |
| `activity_events` | A line in "recent activity" |
| `occupancy_events` | One anonymous count at a doorway: direction and time |
| `user_state` | What one person has read |

**Sensors and cameras** (counts and status only; no table has a column for a picture, an address or a camera's password)

| Table | One row is |
|---|---|
| `device_events` | The id of an event that was received, so the same one is never counted twice |
| `test_events` | Something a device sent in test mode. Nothing live reads this |
| `cameras`, `camera_zones` | A camera a gateway found, and the areas and lines drawn on its view. Who confirmed that nothing private is in view |
| `camera_configs` | One version of what an administrator switched on for a gateway. Never changed, only followed by the next |
| `area_readings` | The newest number of people for one drawn area |
| `area_flow` | How many people crossed a drawn line in 15 minutes, each way |

**History** (the database itself refuses edits, and deletes before a year)

| Table | One row is |
|---|---|
| `audit_events` | A change to a pass or setting, and who made it |
| `access_events` | Someone signed in, failed to, was invited, removed, … |

**Shared, without any school's data**

| Table | One row is |
|---|---|
| `schema_migrations` | A migration that ran |
| `rate_limits` | A counter of tries, under a hashed key |
| `job_runs` | When a job last ran |

## How the main ones connect

```mermaid
erDiagram
  schools ||--o{ users : has
  schools ||--o{ students : has
  schools ||--o{ teachers : has
  users ||--|| memberships : "is a"
  memberships }o--o| students : "is the student"
  memberships }o--o| teachers : "is the teacher"
  users ||--o{ sessions : "is signed in on"
  users ||--o{ identities : "signs in with"
  teachers ||--o{ students : "homeroom"
  students ||--o{ passes : "asks for"
  teachers ||--o{ passes : "class"
  destinations ||--o{ passes : "goes to"
  buildings ||--o{ floors : has
  floors ||--o{ areas : has
  floors ||--o{ destinations : has
  devices ||--o{ cameras : "looks after"
  cameras ||--o{ camera_zones : has
  areas ||--o{ area_readings : "newest number"
  students ||--o{ student_exceptions : has
```

Every arrow is a foreign key that **includes `school_id`**, so a record can't even point at another school's record.

## How schools are kept apart

`inSchool()` starts a transaction and tells PostgreSQL which school it is for. From then on row-level security shows and accepts only that school's rows. No school set: no rows. [multi-tenancy.md](multi-tenancy.md) has the details.

A few questions come before the school is known: "which school has this code?", "whose session is this?". They are functions in the database (`school_by_code`, `session_by_token`, `school_by_token`, and for people who arrive from Clever `schools_by_identity` and `schools_by_connection`). Each answers one narrow question and needs a public code or a secret nobody can guess.

## Changing it

1. Add `db/migrations/0010_short_name.sql`. Never edit a file that has run: the server compares fingerprints and refuses.
2. A new table needs `school_id`, foreign keys that include it, `ENABLE ROW LEVEL SECURITY`, the `own_school` policy and `GRANT`s. Copy the end of `0004_roster.sql`. `tests/unit/isolation.test.mjs` fails if you forget.
3. Change `LATEST_MIGRATION` in `src/server/db.ts`.
4. Make a backup, then `npm run db:migrate`. Each file is applied completely or not at all.

**Going back** means restoring the backup. There are no "down" migrations: they are rarely tested and can lose data.

## How long things are kept

Settings → Privacy decides for passes and history. The server cleans up every hour (`src/server/maintenance.ts`).

| What | How long |
|---|---|
| Passes, alerts, chat, activity, counts | What the school chose |
| History | What the school chose, at least one year |
| Whose a bathroom pass was | 15 minutes on screens, 24 hours in the database. After that the pass has no student. See below |
| Ids of received events | 2 days |
| Test events | 7 days |
| People crossing a line, per 15 minutes | 90 days |
| Sessions | 12 hours at most |
| Unused invitations | 30 days |
| Backups | 35 days |

**Bathroom passes.** RealPass keeps no bathroom history of a student. While a pass is open, staff see whose it is. A day after it ends, the hourly clean-up removes the student, the reason and the notes from it and deletes the lines in "recent activity" and the alerts about it (`src/server/bathroom-privacy.ts`). What stays: which bathroom, when, and for how long. Passes from before migration 0008 are only counted, not changed, until whoever runs the server decides: `npm run erase-bathroom-history` shows how many there are, and `-- --yes` erases them for good. Backups made earlier still have them for up to 35 days.

## Encryption

- **On the way:** in production, a database on another machine must use TLS with a checked certificate (`sslmode=verify-full`). RealPass refuses to start without it.
- **At rest:** the hosting service or the machine's disk encryption does this. RealPass doesn't and can't check it. **You have to turn it on.**
- **Extra, by RealPass:** two-step keys and Google permissions (AES-256-GCM, tied to their row) and backups (AES-256).
- **Not encrypted separately:** names, emails, passes, accommodations. Whoever can read the running database as its owner can read them.

Backups and restoring: [backup-and-recovery.md](backup-and-recovery.md).
