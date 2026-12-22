# RealPass

**School movement management.** RealPass is a digital hall-pass platform for schools: students request passes, bathroom requests are approved automatically when there is room, teachers decide everything else, and administrators see the whole building.

It has three parts:

- a **public website** (home, platform, how it works, pricing, request a demo);
- the **app** at `/app` (also `/demo`): a school picker, then that school's student, teacher, hall monitor and administrator screens;
- a **backend** (Next.js route handlers + PostgreSQL) that stores every school separately, with accounts, roles, server-side permission checks and an audit trail.

> **Status: a working pilot candidate, not production-ready.** Authentication, tenant isolation and authorization are implemented and covered by automated tests, but they have not had an independent security review, and no email provider, single sign-on or real school system has been connected. See [Before a real pilot](#before-a-real-pilot).

---

## Quick start

You need **Node 22.18 or newer** and **PostgreSQL 16**. The easiest way to get PostgreSQL on your own computer is Docker.

### Set up the database

```bash
npm install
```

```bash
cp .env.example .env.local
```

```bash
docker compose up -d db
```

```bash
npm run db:migrate
```

If you installed PostgreSQL yourself instead, create an empty database and put its address in `DATABASE_ADMIN_URL`. `db:migrate` creates the tables and the app's own limited user (the one in `DATABASE_URL`).

### Start

```bash
npm run dev
```

Open http://localhost:3000/app and choose a demo school. The three demo schools are created on first visit.

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server with the backend |
| `npm run build` then `npm run start` | Production build and server |
| `npm run build:static` | Offline preview in `out/`: website + the three demo schools running in the browser. No server, no accounts |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:seed` | Create the three demo schools (safe to run again) |
| `npm run db:reset-demo -- RPS-DEMO-1042` | Wipe one demo school back to its starting data |
| `npm run school:create -- --name "…" --code … --admin-email … [--timezone …] [--admin-name …]` | Create a real school and print a one-time link for its first administrator |
| `npm run lint` | ESLint |
| `npm run test:unit` | Approval rules + backend tests (Node's built-in runner) |
| `npm run test:e2e` | All browser checks, each on its own new database and server. After `npm run build`; add `-- monitor` for only one. After `npm run build:static`, `-- --static` checks the offline preview. Needs `npm i -g playwright && playwright install chromium` |

---

## Schools

### Demo schools (fictional)

| Code | School | Rules that differ |
| --- | --- | --- |
| `RPS-DEMO-1042` | Ridgeline High School | 8-minute bathroom passes; automatic approval when there is room; full bathroom → teacher decides |
| `RPS-DEMO-2085` | Cedar Valley High School | 6-minute passes; smaller bathroom limits; at most 2 students out to the same bathroom; full bathroom → student waits; Mountain time |
| `RPS-DEMO-3016` | Harbor Point Academy | 10-minute passes; automatic approval off (teachers decide); unreliable sensor → pass limits only; Eastern time |

Each demo school has its own students, staff, bathrooms' names, cameras, passes, alerts, chat, announcements, settings and change history. Every person in them is fictional. Demo schools use **simulated** sensors and background activity, and they are labeled "Demo school" on every screen.

Open one from the picker as a student, teacher, hall monitor or administrator, or type its code. **Switch school** (top bar) returns to the picker; the school keeps its data.

**Demo codes are not passwords.** A demo code only opens that fictional demo school, through three fixed demo accounts with no password. It can never open a real school: the server refuses a real school's code on the demo endpoint, a demo session is rejected by any non-demo school, and there is no universal administrator password or bypass anywhere. Demo schools are **off in production** unless you set `REALPASS_DEMO_SCHOOLS=on`.

### Real schools

A real school starts empty: no students, no passes, no simulated anything.

1. Create it on the server:

   ```bash
   npm run school:create -- --name "Lakeside High School" --code LHS-2027 --timezone America/Chicago --admin-email principal@lakeside.example
   ```

   It prints a one-time invitation link (valid 7 days). There is no default password.
2. The administrator opens the link and chooses a password (at least 10 characters, a letter and a number).
3. **Set up your school** on their home page lists what to do, in order: name and time zone, bell schedule, bathrooms and places, pass rules, teachers, students, sign-in links, two-step sign-in. What can be worked out from the data ticks itself.
4. People are added in **School Settings → People and devices**:
   - **Add many people** reads a CSV file, for example one from the student information system. It shows who would be added, updated or left out before anything changes. A file never removes anyone and never makes an administrator. Afterwards each person needs a sign-in link (emailed, or downloaded as a list). Links work once, for 14 days, and **whoever opens a link first gets into that account**.
   - **Invite someone** makes one invitation (teacher, hall monitor, student or administrator), shown once, and emailed if the server has an email account (`SMTP_URL`).
5. People sign in from the picker: school code → email → password. The school code only identifies the school; access always needs the person's own account.

Add teachers before students, so each student can be linked to a homeroom teacher. Homeroom is optional: a student without one says whose class they are in when they ask for a pass.

**Building layout:** bathrooms are listed as boys', girls' and all-gender everywhere (`placeGroups()` in `src/lib/school.ts` decides the order and headings). RealPass does not store a student's gender; students see every group and choose. Real schools currently start from the standard layout (7 bathrooms on 3 floors, nurse, office, library, counseling). Names, locations, limits and open/closed status are editable, and places the building doesn't have can be switched off; adding or removing bathrooms is not built yet.

---

## Backend

| Piece | Where |
| --- | --- |
| Database connection, transactions, one school at a time | `src/server/db.ts` (PostgreSQL through the `pg` package) |
| Tables, permissions and the rules that keep schools apart | `db/migrations/*.sql`, applied by `src/server/migrate.ts` |
| School data (load/save, isolation) | `src/server/repo.ts` |
| Accounts, sessions, passwords | `src/server/auth.ts`, `src/server/accounts.ts` |
| Adding and updating many people (one engine for files, Google and Clever) | `src/server/roster.ts`, file reading in `src/lib/roster-file.ts` |
| Reports of a real school (its own passes only) | `src/server/reports.ts` |
| Authorization of every change | `src/server/commands.ts` (with the command list and validation in `src/lib/commands.ts`, settings validation in `src/server/validate-settings.ts`) |
| What each role is allowed to see | `src/server/snapshot.ts` |
| Sign-in limits | `src/server/limits.ts` |
| Change history (what changed) | `src/lib/settings-history.ts`, protected by triggers in `db/migrations/0001_initial.sql` |
| People and sign-in records (who can get in, who tried) | `src/server/access-log.ts` |
| Security headers and page policy | `src/server/security-headers.ts`, `src/proxy.api.ts`, `next.config.ts` |
| Schools, seeding, demo reset | `src/server/schools.ts`, `src/lib/demo-schools.ts` |
| HTTP helpers (cookies, CSRF, errors) | `src/server/http.ts` |
| API routes | `src/app/api/**/route.api.ts`, described in [docs/api.md](docs/api.md) |
| Pass rules, simulation, monitoring | `src/lib/reducer.ts`, `src/lib/policy.ts`, `src/lib/auto-approval.ts`, `src/lib/engine.ts` (the same code runs on the server and in the offline preview) |

### How data is kept separate

- **The database itself refuses.** Every request opens a transaction for one school, and PostgreSQL's row-level security then shows and accepts only that school's rows. A query that forgets to name the school still can't reach another one. `tests/unit/isolation.test.mjs` attacks every table this way.
- The app connects as a limited user that can't switch this off, change tables or delete history. Only the database owner can, and the running app doesn't have the owner's password.
- Every table has a `school_id`, every query filters by it, and every link between two records includes it.
- An account belongs to one school. Someone who works at two schools has two accounts, so one school can never reset or lock an account at another.
- A session belongs to exactly one school. The server takes the school from the session, never from the request.
- Every change is a command checked on the server: role (student / teacher / hall monitor / administrator), ownership (students only their own passes, teachers only their own class), and the school's permission settings (for example whether teachers may end passes or grant extensions).
- What is sent back is redacted per role: students see only their own passes (others appear as anonymous counts) and no alerts or chat; teachers see students from other classes only while they are out on a pass, and never why; hall monitors see who is out now or came back in the last 15 minutes, and never the reason, notes, accommodations or history.
- Automated tests check that each demo school's records, settings and people never appear in another school, and that demo sessions can't reach real schools.

### Authentication

- Passwords are hashed with scrypt at the strength OWASP recommends (N=2^15, r=8, p=3), outside the main thread. Older hashes are upgraded at the next sign-in. Easy passwords ("Password123", someone's own name) are refused.
- Sessions are random 256-bit tokens in an HttpOnly, SameSite=Lax cookie (in production always HTTPS-only, except on `localhost`). Only a hash of the token is stored. A session ends after 12 hours, or earlier when nobody uses it: 1 hour for administrators, 4 for teachers, 2 for students. Administrators change that in **Settings → Sign-in rules**. A screen refreshing by itself doesn't count as use.
- **Settings → Your account**: change your password (signs you out everywhere else), two-step sign-in with an authenticator app and recovery codes, and the devices you're signed in on.
- **Forgot password**: an administrator makes a one-time reset link (**People and devices → Sign-in help**), or the person asks for one by email if the server can send email. For a school's only administrator: `npm run account:reset -- --code CODE --email person@school.org` on the server.
- **Sign in with Google**: an administrator turns it on in **Settings → Google and Clever**. It works only for people who are already at the school, and two-step sign-in still applies. Tested against a stand-in, not the real Google: [docs/google.md](docs/google.md).
- **Log in with Clever**: the same, also from Clever's own page. An email address from Clever proves nothing, so an account that is already in use needs its RealPass password once. Tested against a stand-in, not the real Clever: [docs/clever.md](docs/clever.md).
- Two-step sign-in can be required for administrators or all staff. Keys are stored encrypted with `REALPASS_SECRET_KEY`.
- Requests that change anything must carry the `x-realpass: 1` header and come from the same origin (CSRF protection).
- Wrong passwords are limited to 8 per account in 15 minutes, counted in the database, so changing address or server doesn't help. A browser that has signed in before has its own 8 tries, so a stranger's guesses don't lock out the owner. Using a real invitation is never limited; trying made-up ones is.
- Administrators see sign-ins, blocked attempts, invitations, removals and device keys under **Change history → People and sign-ins**.
- Wrong password and unknown email get the same message.
- Removing a member signs them out immediately.

What was found and fixed: [audit report](docs/security/audit-report.md). What is still open: [remaining risks](docs/security/remaining-risks.md). Whether it is ready for a real school (not yet): [production readiness](docs/production-readiness.md). All documents: [docs/README.md](docs/README.md).

### Environment variables

Copy `.env.example` to `.env.local`. The database addresses contain passwords, so treat them as secrets.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL, as the app's limited user. In production, a database on another machine must use `?sslmode=verify-full` |
| `DATABASE_ADMIN_URL` | unset | The database owner. For commands only (`db:migrate`, backups); leave it out of the web server |
| `DATABASE_POOL_MAX` | `10` | Database connections per server |
| `REALPASS_BACKUP_KEY`, `BACKUP_DIR`, `BACKUP_KEEP_DAYS` | unset, `backups`, `35` | For the backup commands only |
| `BACKUP_EXPECTED_HOURS` | unset | The app reports an error when the last good backup is older than this |
| `REALPASS_ERROR_WEBHOOK` | unset | Gets a short message for every server error |
| `REALPASS_SECRET_KEY` | unset | Encrypts two-step sign-in keys (`npm run keys:new`). To replace it: put the old one in `REALPASS_SECRET_KEY_OLD`, restart, run `npm run keys:change`, then remove it |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | unset | Sign in with Google and people from Google Workspace. How to get them: [docs/google.md](docs/google.md) |
| `CLEVER_CLIENT_ID`, `CLEVER_CLIENT_SECRET` | unset | Log in with Clever and people from Clever. Takes an agreement with Clever: [docs/clever.md](docs/clever.md) |
| `SMTP_URL`, `MAIL_FROM` | unset | An account to send email from. Without them, administrators copy links themselves |
| `REALPASS_PUBLIC_URL` | `http://localhost:3000` | The address people open. Used in links in emails and on the command line. Required in production to send email |
| `REALPASS_DEMO_SCHOOLS` | `on` in development, `off` in production | `on` lets anyone open the fictional demo schools |
| `REALPASS_TRUSTED_PROXIES` | `1` | How many proxies are in front of the app. Used to find a visitor's real address for the sign-in limits |
| `NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT` | unset | Where the website's request-a-demo form posts (see below) |

### Migrations and seeding

`npm run db:migrate` applies the files in `db/migrations` that have not run yet, in order, each in its own transaction. Run it before starting a new version. The server never changes tables by itself: if the database is behind, `GET /api/health` fails and the server's log says what to run. Add new files at the end; never edit one that has shipped.

**Coming from the old SQLite version?** `npm run db:import-sqlite -- ./data/realpass.db` copies real schools into an empty, migrated database. The old file is only read. Everyone signs in again with the same password.

`npm run db:seed` creates the three demo schools if missing. `npm run db:reset-demo -- CODE` wipes and reseeds one. Administrators can also reset a demo school from the app (with a confirmation).

### Backups, upkeep and leaving

| Command | What it does |
|---|---|
| `npm run db:backup -- [FOLDER] --check` | Writes an encrypted backup of the whole database, removes ones older than `BACKUP_KEEP_DAYS` (35; the newest three always stay), then restores the new one into a temporary database and compares every table |
| `npm run db:backup-check -- [FILE or FOLDER]` | Does that check for an existing backup |
| `npm run db:restore -- FILE` | Restores into a **new, empty** database (`DATABASE_ADMIN_URL`). It refuses a database that already has tables |
| `npm run roster:sync` | Updates people from Google and Clever, for schools that turned on nightly updates. Run it every night, after the backup |
| `npm run maintenance` | Removes what is past its retention time, now. The server also does this every hour |
| `npm run erase-bathroom-history` | Shows how many finished bathroom passes from before migration 0008 still have a student on them. With `-- --yes` it removes the students for good |
| `npm run school:export -- --code CODE --out FILE` | Everything one school has, for a school that leaves. Passwords and keys are left out |
| `npm run school:delete -- --code CODE --name "Exact name"` | Deletes a school and everything in it. Can't be undone |

Backups need `REALPASS_BACKUP_KEY` and the PostgreSQL client tools (`pg_dump`, `pg_restore`), the same version as the database or newer. **Keep a copy of the key somewhere other than the backups, and copy the backups to another place than the database server.** Nothing here does that copying for you. To practise a restore: create an empty database, point `DATABASE_ADMIN_URL` and `DATABASE_URL` at it, run `db:restore`, `db:migrate`, then start the server on it.

Administrators can download or erase one student's records from the student's page. Change history and the sign-in record can't be edited by anyone, so entries that mention an erased student stay until the school's history retention ends.

### Hardware: doorway sensors and cameras

Real schools can connect two kinds of devices. Both send numbers only, each with its own key, and both start with nothing: until a device reports, RealPass says **not monitored** and never assumes that a place is empty.

- **Doorway sensors without a camera** at bathroom entrances: in, out, and a time.
- **A gateway** (`edge/`, a program for a computer at the school) that reads the school's own IP cameras, or analog cameras through a recorder or encoder, in hallways, stairwells and other shared areas. It counts there and forgets each picture. **Never at a bathroom or its entrance.**

Setting them up: **[docs/cameras-and-sensors.md](docs/cameras-and-sensors.md)**. Which hardware: **[docs/hardware.md](docs/hardware.md)**. What they may send: **[edge/contract](edge/contract/README.md)**. **No real camera, recorder, sensor or NVIDIA device has been connected yet.** Everything is tested with stand-ins.

### Deploying

RealPass needs a Node 22.18+ server, a PostgreSQL 16 database and HTTPS. `deploy/compose.yaml` runs all of it on one machine, with automatic certificates and checked nightly backups. Step by step: **[docs/deployment.md](docs/deployment.md)**. Restoring: **[docs/backup-and-recovery.md](docs/backup-and-recovery.md)**.

`GET /api/health` answers `{"ok":true}` when the server can use its database. Any number of app servers can share one database.

### Automatic checks

On every push GitHub runs the lint, type, unit, database and browser tests, builds and starts the containers, looks for known vulnerabilities in packages, and scans for leaked keys and common security mistakes (`.github/workflows/`). Dependabot proposes updates every week.

---

## Website

| Page | Path | Contents |
| --- | --- | --- |
| Home | `/` | Headline, **Request a demo** and **Explore the interactive demo**, screenshots of the real demo, roles, automatic approval, features, privacy approach, pricing preview, FAQ |
| Platform | `/platform` | Digital passes, automatic bathroom approval, occupancy and congestion, staff dashboards, overdue alerts, hallway monitoring, reporting and admin controls |
| How it works | `/how-it-works` | The five-step workflow and what a rollout involves |
| Pricing | `/pricing` | Plan cards, comparison table, what every plan includes, hardware priced separately, FAQ |
| Request a demo | `/request-demo` | Form: school name, work email, role, approximate enrollment, notes |

Screenshots in `public/screens/` are captured from the demo itself (simulated data) and are labeled that way on the site. There are no testimonials, customer logos or adoption numbers.

### Pricing (proposed launch pricing, labeled as such on the site)

| Plan | Price | Students | Adds |
| --- | --- | --- | --- |
| Starter | $250/month | up to 500 | Complete core platform, standard onboarding and support |
| School | $500/month | up to 1,000 | Expanded reporting and exports, advanced policy configuration, individual student exceptions, supported sensor integrations, guided onboarding |
| Campus | $1,000/month | up to 2,500 | Multi-building, expanded permissions, advanced reporting, additional integrations, dedicated implementation, priority support |

Larger deployments: contact sales. Hardware, installation and third-party costs are listed separately. Plan data lives in `src/site/pricing.ts`.

One interpretation to confirm: because sensor integrations start at the School plan, the site says Starter shows bathroom availability from active passes, and live occupancy from doorway sensors starts at School.

### Connecting the request-a-demo form

The phone number shown for demos is set in `src/site/contact.ts`.

Without configuration the form **does not send anything**. It validates the fields, keeps the request in the visitor's browser (`localStorage`, key `realpass-demo-requests`) and tells the visitor plainly that it was not sent, with a button to copy the details.

To deliver requests, set an endpoint that accepts a JSON `POST` at build time:

```bash
NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT=https://your-endpoint.example/demo-requests npm run build
```

The body is `{ school, email, role, enrollment, notes, submittedAt }`. The form shows "Request sent" only when the endpoint answers with a 2xx status. Anything you connect it to (a CRM form handler, a serverless function) should add spam protection and its own privacy notice.

---

## Automatic bathroom approval

The request flow (`src/lib/auto-approval.ts`, enforced on the server):

1. **Request.** The student picks a bathroom and a reason.
2. **Check the rules.** Open/closed, blackout times, daily limits, class and school limits, students out at once per bathroom.
3. **Check availability.** The occupancy estimate is compared with the bathroom's "people inside at most" limit.
4. **Decide.** Room and a trusted count: the pass starts immediately ("Approved automatically"). Full: the student sees that it's busy, and the request goes to the teacher or the student waits, as configured.
5. **Never guess.** If the count is missing, the feed is paused or accuracy is too low, RealPass never treats the bathroom as empty and uses the configured fallback: *teacher decides* or *pass limits only*.

Administrators set, per school and per bathroom: people inside at most, pass time limit, passes at once, automatic approval on/off, the fallback, and open/closed (with a reason). Important changes ask for confirmation and a reason, and are saved in the change history.

---

## What each role sees

### Student

- **Home:** tiles for the 7 bathrooms and for the nurse, main office, library and counseling, each with its time limit and how busy it is.
- **Three taps to request:** tile, reason, **Send request**. For bathrooms, a box says whether it will be approved automatically, is full, or goes to the teacher and why.
- A live pass with a timer, a **4-digit pass code** staff can check, and **I'm back in class**.
- **Urgent access** skips approval and ordinary limits.

### Teacher

- **Home:** *Waiting for you* (approve, ask or deny on the tile, with a one-line reason when a bathroom request came to them), *Out of class* with timers, *Back from a pass*, and the class list.
- **Passes**, **Chat**, **My Class**, **Check-ins**.

### Hall monitor

For staff who walk the halls. One screen, made for a phone:

- **Check a pass:** type the 4-digit code a student shows. The answer comes from pass records only.
- **Out right now:** who is out, from which room, to where, and how long. Not why.
- **Report something** to the office: someone needs help, something is broken or unsafe, a crowd, or a question about a pass. A report is an alert that a person reads. It never changes a pass or a record by itself.

Hall monitors can't approve, deny or end passes, change settings, or open reports, chat, the class lists or the change history. The server refuses all of these, not only the screen.

### Administrator

Five navigation groups, each with its own sub-pages:

| Group | Pages |
| --- | --- |
| Overview | Needs attention, Announcements, Teacher Chat |
| Passes and Alerts | Active passes, Alerts (both with **Check a pass code**) |
| Bathrooms and Locations | Bathrooms (status table, **Manage** per bathroom, **Correct occupancy**, doorway sensors), **Hallway Intelligence**, **Cameras and sensors**, **Secure Mode**, Building and locations |
| School Settings | School info, Pass rules, Bathrooms, Demo and pause (demo schools only); under Advanced: Bell schedules, Permissions, Privacy; **People and devices** |
| Advanced | A hub that links to Reports, Change history, Detailed policies, Student exceptions, Which rule applies?, Preview changes, Permissions, Bell schedules, Privacy and Building |

Plain-language names replace earlier jargon: *Which rule applies?* (policy inheritance), *Sensor accuracy* (occupancy confidence), *Correct occupancy* (sensor reconciliation), *Student exceptions* (individual overrides), *Follow-up alerts* (escalation), *Preview changes* (simulator), *Change history* (audit log), *Reports* (analytics). Nothing was removed: the six policy tabs and every settings section are still there, reorganized.

**Reports and Preview changes** use a real school's own finished passes. A new school sees empty reports until its first full day, and the preview starts after 5 school days. Only the demo schools have a made-up history.

### When something goes wrong

- **No connection:** after two failed refreshes (or as soon as the browser is offline) a notice says the screen is a copy, and from when. It goes away by itself.
- **A page crashes:** the person sees what to do instead of a white page (`src/app/error.tsx`, `src/app/global-error.tsx`), and the server's log gets the kind of error and the page. Emails and long numbers are blanked first (`/api/page-error`).

---

## Hallway Intelligence

**Bathrooms and Locations → Hallway Intelligence** shows, without knowing who anybody is:

- whether anything is being counted (running, paused, or "no sensor connected");
- how many people crossed bathroom doorways in the last 30 minutes, counted by sensors without a camera;
- how busy each entrance is (normal / busy / congested) against a normal day at that time, and how far the count can be trusted;
- in real schools: the shared areas that cameras watch, with the honest answer for each;
- **alerts needing staff review**, each with **Ask staff to check** (posts in Teacher Chat) and **Mark reviewed**;
- recent activity, what is and isn't monitored, privacy rules, and how to connect hardware.

Every pattern alert is labeled **"Pattern, not a violation."** Anonymous counts can suggest that an area needs a staff member nearby. They never identify a student, never say where a student is, and never decide that a rule was broken. Alerts about a specific student come only from pass records, return confirmations or staff reports. RealPass never takes disciplinary action on its own.

**Demo schools:** simulated doorway sensors (drawn light beams, no camera), made-up counts, **Pause/Resume simulated sensors** and **Reset demo**. Labeled **SIMULATED DOORWAY SENSORS — NO LIVE SENSOR CONNECTION.**

### Simulated hallway cameras (demo schools)

In the demo schools administrators also get a wall of **hallway and stairwell cameras**: four per floor (twelve in all): the main hallway, the spaces under or beside both stairwells (for example **Under the east stairwell**), and a quiet back hallway (for example **Back hallway by the gym**, a dead end toward the gym's side doors). The wall is grouped by floor. Each camera has an outlined **watch area** and times how long anonymous figures stay in it.

- **During class only**, if anyone stays in a watch area past the school's limit (default **5 minutes**), an alert appears: *"2 people have stayed under the east stairwell for 5+ minutes during Period 3. Active passes that leave from or go to the first floor right now: 4."* Actions: **Ask staff to check** (posts in Teacher Chat, naming the place, not a person), **Check a pass code**, **Mark reviewed**.
- At passing time and lunch, people gathering is normal and is not flagged.
- The limit (2–30 minutes) is set by administrators under **Flag after** on the camera wall or in **Settings → Bathrooms → Hallway cameras**; changes are saved in the change history. Teachers and students can't change it and don't receive the camera data (checked on the server).
- Floor filter, per-camera counts (in view now, came by in 30 minutes, staying past the limit), and a **Staying during class** tile.

What the cameras **can't** do, by design: tell who someone is, or whether a figure is a student, a teacher, a custodian or a visitor. RealPass does not guess "student" from someone's body or build. That would be biometric inference, it would be unreliable (many teenagers are adult-sized), and it would run into state biometric-privacy laws. The figures are identical plain shapes with no face or other traits, and the only data kept per figure is a throwaway track number and the times it was in view. A lingering alert means "a staff member should walk by", never "someone is skipping"; whether a student has a pass is checked by a person, with the pass code.

They are drawn by RealPass, not video. Real schools don't have this wall. They connect their own cameras through a gateway, see numbers instead of figures, and have no alert for people who stay: only for areas that stay over the limit the school set.

### Privacy rules (built in, not settings)

- No cameras in bathrooms, at bathroom entrances or in other private spaces. Bathroom doors are counted by sensors without a camera, in the demo too.
- No facial recognition, no biometric identification (face, gait, voice), no vaping detection.
- No identifying individual students from anonymous counts or footage, and no classifying people as students from their body or build.
- No automatic disciplinary decisions. Elapsed pass time doesn't establish where a student is.
- Pictures are looked at in memory at the school and never saved. RealPass never receives one, and has no page that could show video.
- No bathroom history of a student. A day after a bathroom pass ends, RealPass removes the student from it.
- Anonymous counts are deleted after the school's retention period.
- Any real deployment requires school authorization, a privacy review, appropriate notice, and an approved retention policy.

---

## Emergency Secure Mode

An administrator starts it, as a drill or for real. Routine passes pause, everyone sees a banner, and staff get one page with what is known about each area: **occupied**, **verified empty**, **unknown**, **camera unavailable** or **detection unreliable**.

A camera or sensor that sees nobody means **unknown**, never empty. Only a named member of staff who went there and looked can mark a place verified empty. That lasts 10 minutes, or until anything is noticed there. RealPass makes no emergency decisions and never says that a place is safe. More: **[docs/secure-mode.md](docs/secure-mode.md)**.

---

## Alerts

| Alert | Source |
| --- | --- |
| Overdue pass, return not confirmed | Pass records (about a named student) |
| Bathroom congestion | Anonymous entrance counts (about an area) |
| Unusual hallway traffic (no matching passes) | Anonymous entrance counts compared with the number of passes (about an area) |
| Unusual / repeated unusual hallway traffic | Anonymous hallway counts (demo schools only) |
| An area stays over its limit | Counts from hallway cameras (about an area; real schools) |
| A camera or sensor stopped, is covered or was turned | The device itself |
| Unusual pass activity | Pass requests |
| People staying in an area during class | Simulated hallway/stairwell camera watch areas, anonymous (about an area; demo schools only) |

---

## Tests

| Command | What it checks | Last result |
| --- | --- | --- |
| `npm run test:unit` | 14 approval-rule tests, 10 tests of the simulated hallway cameras (older saved demos get the starting picture; four cameras per floor and none in bathrooms; new groups appear now and then over a class period, not constantly; figures carry no identifying data; lingering alerts only during class, anonymous and worded as a reason to look; limit validation; pause freezes time; real schools have none) and 29 backend tests on a temporary PostgreSQL database with the real route handlers: migrations; all 3 demo codes; pass, settings and directory isolation between schools; demo sessions can't open a real school; CSRF; sign-in required; input validation (400/413); student, teacher and admin permissions; closed and full bathrooms; request → approve → return → verify; alerts stay anonymous; role switching stays in one school; pause/resume/reset; persistence across a new database connection; real-school invitations, weak passwords, reused links, wrong school, case-insensitive email, removed members, logout, rate limiting; hardware key scope, fake keys, stale times; hallway camera data and the lingering limit are admin-only. Also 16 tests that attack the separation of schools in the database directly, 11 on guessing passwords and joining together, 24 other security tests, 9 on what each role can see and do, 12 with several server processes on one database and screens refreshing, 1 for moving from SQLite, 26 on accounts (passwords, reset links, email, two-step sign-in, sessions), 11 on upkeep (retention, encrypted backups and real restores, a student's records, a school leaving, what the log says), 2 for bathrooms separated by gender, 28 on adding many people (reading files, the preview, sign-in links, what a list can never do), 7 on reports, the setup list and crash reports, and 29 on Google (connecting, signing in, forged answers, bringing people in, disconnecting) against a stand-in for Google, 30 on Clever (connecting only your own school, signing in, emails that prove nothing, forged links, half lists) against a stand-in for Clever, and 14 that go through every API address and every command, one by one: each role, requests from other websites, nonsense, database commands in text fields and another school's records. Another 59 are about sensors, cameras, the building, bathroom privacy and Secure Mode: counts that arrive twice or late, what can't be switched on, and who may say that a place is empty | 332/332 |
| `node tests/e2e/security.cjs <url> [<second url>]` | Attacks running servers: headers and page policy, injected scripts, scripts typed into names and messages, framing, a class joining at once, 60 changes at once, password guessing from made-up addresses, the change history and sign-in records. Give two servers on one database to test both | 39/39 |
| `node tests/e2e/accounts.cjs <url>` | Joining, changing and resetting passwords, emails, two-step sign-in and recovery codes, requiring it, devices, sign-in rules, helping someone who is locked out, and downloading and erasing a student's records. The top of the file says what the server needs | 39/39 |
| `node tests/e2e/setup.cjs <url>` | A new school from its first link to its first pass: the setup list, teachers and students from a file, sign-in links, a student without a homeroom, editing people and places, empty reports, no demo words on any page, a lost connection and a crashed page. Needs the server's `DATABASE_URL` | 28/28 |
| `npm run test:e2e -- google` | An administrator connects Google and brings people in, a student signs in on a phone, who is refused, linking and unlinking, disconnecting. Starts its own stand-in for Google | 30/30 |
| `npm run test:e2e -- clever` | An administrator connects Clever, chooses the school and brings people in; a student signs in on a phone and another from Clever's own page; who is refused; disconnecting. Starts its own stand-in for Clever | 27/27 |
| `node tests/e2e/monitor.cjs <url>` | The hall monitor's screen: who is out, checking a code, reporting to the office and seeing that it was read, pages they can't open, and fitting a phone and every width in between | 16/16 |
| `node tests/e2e/schools.cjs <url>` | School picker; each code opens its own school; the Bathrooms page links to the hallway cameras; code entry and unknown codes; a pass in one school is invisible in another; changes show up in a second browser; Hallway Intelligence (banner, levels, 3 doorway sensors, 12 hallway and stairwell cameras grouped by floor, floor filter, lingering alert and pass-code check, changing the limit clears the flag, review queue, Ask staff to check, pause/resume, reset confirmation); all 14 admin pages; real school created from the CLI → invitation → admin screens without demo controls → invite a teacher → sign out → wrong password → sign in; phone layout. Needs the server's `DATABASE_URL` in the environment | 73/73 |
| `node tests/e2e/demo.cjs <url> [--static]` | Every role and shared state, automatic approval and fallbacks, pass codes, bathrooms separated by gender, bathroom controls, cameras and occupancy correction, chat, admin navigation, persistence and reset | 62/62 server, 62/62 static |
| `node tests/e2e/site.cjs <url> [--static]` | Every website page and link, pricing, form behavior, mobile menu, demo phone number, no overflow | 75/75 |
| `node tests/e2e/mobile.cjs <url> [--static]` | Phone navigation and menus, request and approve on a phone, every view of every role at 320–1440 px | 21/21 |
| `npm run test:e2e -- cameras secure` | Connecting a gateway, confirming views, switching uses on, test mode, earlier setups; and Secure Mode with all five answers for each role | 54/54 |
| `REALPASS_EDGE_PYTHON=… npm run test:e2e -- gateway` | The real gateway program with a stand-in camera and a real RealPass: from the sign-up code to the number on the screen, and back | 28/28 |
| `cd edge && pytest` | The gateway by itself: live streams, ONVIF, models, lost connections, and that no picture reaches a disk. See [edge/README.md](edge/README.md) | all passed |
| `node tests/load.mjs <url> [people] [seconds]` | Fills an empty test school with people and lets all their screens refresh while students ask for passes. See the top of the file. On a 4-core test machine that also ran the database and the test itself: 2,500 people on one server process, 95% of refreshes under 71 ms, no errors |

E2E results above were run against `next start` (production build) and the static export. A production build has demo schools off, so start it with `REALPASS_DEMO_SCHOOLS=on` for these tests. `schools.cjs` and `security.cjs` also need the server's `DATABASE_URL`. The unit tests make a new database for each test file and delete it afterwards, on the server in `TEST_DATABASE_URL` (default: the local one from `compose.yaml`).

---

## What is real, simulated, or not built

| Works (tested) | Simulated | Not built / needs outside setup |
| --- | --- | --- |
| Separate schools in one database with server-side permission checks | Everyone in the 3 demo schools | Sending email through a real provider (tested only with a test mail server) |
| Accounts by invitation, password sign-in, sessions, sign-out, member removal | Doorway sensors, hallway cameras, counts and congestion in the demo schools | Signing in with Google or Clever and people from there: built, tested only against stand-ins, needs your credentials and a test with the real ones ([docs/google.md](docs/google.md), [docs/clever.md](docs/clever.md)). Microsoft: not built |
| Passes, approvals, returns, alerts, chat, announcements, exceptions, coverage, settings and audit history saved on the server and visible across devices | Demo background activity, AI-style alerts and chat replies | Any **real** camera, recorder, doorway sensor or NVIDIA device: the software for them is built and tested against stand-ins only ([docs/hardware.md](docs/hardware.md)). How accurate the counting is in a real hallway: not measured |
| Automatic bathroom approval with safe fallbacks, enforced on the server | — | A managed database and multi-server scaling |
| Device keys, heartbeats, counts that arrive twice or late, test mode | — | Independent security review, privacy/legal review |
| Floors, bathrooms and shared areas that a school can change | — | Other grades than 9 to 12 |
| Emergency Secure Mode and the five answers | — | Any link to the police, a building alarm or door locks |
| Offline preview of the demo schools (static build) | — | |

---

## Before a real pilot

The short version of [docs/production-readiness.md](docs/production-readiness.md):

1. Independent security review and penetration test of authentication, sessions and tenant isolation.
2. Privacy and legal review (FERPA and state student-privacy law), a data processing agreement, notice to families, and an approved retention policy.
3. An email account to send invitations and password resets from (built and tested against a test mail server, not with a real provider).
4. Production hosting with HTTPS, a managed PostgreSQL database, automated backups and monitoring.
5. Google or Clever credentials, and the first test in [docs/google.md](docs/google.md) or [docs/clever.md](docs/clever.md).
6. If sensors or cameras are wanted: a legal review of exactly that, the order in [docs/hardware.md](docs/hardware.md#what-to-try-first-in-this-order), and weeks in test mode with somebody counting along.

---

## Tech

Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, lucide-react, PostgreSQL 16 through `pg`. The gateway in `edge/`: Python 3.10 or newer, ONNX Runtime, PyAV (FFmpeg), SQLite. API route files are named `route.api.ts` so the static export leaves them out (`pageExtensions` in `next.config.ts`).
