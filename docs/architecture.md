# Architecture

How RealPass is put together, why, and where to look. Written for someone who is taking over the code.

## The pieces

```mermaid
flowchart LR
  B["Browser<br/>src/views, src/components"] -- "HTTPS, JSON" --> R["API routes<br/>src/app/api"]
  R --> S["Server rules<br/>src/server"]
  S --> L["Pass rules<br/>src/lib"]
  S -- "one school per transaction" --> D[("PostgreSQL 16")]
  J["Commands<br/>scripts/realpass.ts"] --> D
  S -. "only if set up" .-> G["Google, Clever"]
  S -. "only if set up" .-> M["Email server"]
  H["Doorway sensors"] -- "device key, numbers only" --> R
  C["The school's cameras"] -- "video, only inside the school" --> E["Gateway<br/>edge/ (Python)"]
  E -- "device key, numbers only" --> R
```

It is **one** Next.js application: website, screens and API together. Schools that connect cameras also run a second program, the **gateway**, on their own computer ([cameras-and-sensors.md](cameras-and-sensors.md)). There is no separate backend to deploy, no message queue and no cache server. That is on purpose: one person can run it.

| Folder | What is in it |
|---|---|
| `src/site` and `src/app/(site)` | The public website |
| `src/views` | One file per screen of the app |
| `src/components` | Parts used by several screens |
| `src/state/demo.tsx` | How screens get their data and send changes |
| `src/lib` | **The rules**: what a pass may do, when a bathroom is full, schedules, alerts. No database, no network. The same code runs on the server and in the offline preview |
| `src/app/api` | One small file per address. Checks who is asking, then calls `src/server` |
| `src/server` | Accounts, permissions, database, Google and Clever, email, backups |
| `db/migrations` | The database's tables, in order |
| `edge` | The gateway: Python, its own tests, and the contract between both |
| `scripts/realpass.ts` | Commands: new school, backup, restore, … |
| `tests` | `unit` (server and rules), `e2e` (real browser), `load.mjs` |

Files that end in `.api.ts` are left out of the offline preview, which has no server.

## What happens when a teacher approves a pass

1. The screen sends `POST /api/commands` with `{"type":"approve","passId":"P-1012"}` and its cookie.
2. `src/server/http.ts` checks that the request comes from RealPass's own page and looks up the session. That gives the person, their role and **their school**.
3. `src/lib/commands.ts` checks the shape of the request.
4. `src/server/schools.ts` opens a database transaction for that school, takes its turn (so two people can't overwrite each other), and loads the school's records.
5. `src/server/commands.ts` decides whether this person may do this to this pass.
6. `src/lib/reducer.ts` works out the new state, and `src/lib/settings-history.ts` writes the history entry. The browser never writes history.
7. `src/server/repo.ts` saves only what changed.
8. `src/server/snapshot.ts` builds what this role may see, and only that is sent back.

Other people's screens ask for news every few seconds. The server answers "nothing changed" with a few bytes unless something they may see is different.

## Decisions, and what they cost

| Decision | Why | What it costs |
|---|---|---|
| **One application**, not separate services | One thing to deploy, test and understand | It has to be scaled as a whole |
| **PostgreSQL only** | Its row-level security keeps schools apart even if our code has a mistake. Managed backups and encryption are easy to buy | Developers need PostgreSQL on their computer (`compose.yaml` starts one) |
| **A school's records are loaded and saved as a whole** | The pass rules stay ordinary functions that are easy to read and test | A school's changes happen one at a time. Measured: 2,500 people on one server, 95% of refreshes under 71 ms |
| **Passes and alerts keep details in a JSON column** | New details need no migration | Harder to query. Reports read the columns next to it |
| **Screens ask every few seconds** instead of a permanent connection | Works on every school network, survives restarts, nothing to keep open | Changes show after a few seconds, not instantly |
| **Accounts belong to one school** | One school can never reset, lock or see an account at another | Someone who works at two schools has two accounts |
| **Our own sign-in**, with the `scrypt` that comes with Node | No outside company holds students' passwords, no monthly price per student. Google and Clever are an addition, not a requirement | We must keep it right. It is the most tested part |
| **Pictures are looked at in the school**, not on our server | Video of children never leaves the building. Works during an outage | A computer at each school, and a second language in the code |
| **Python for the gateway** | The video and AI libraries are made for it, also on NVIDIA Jetson | The same |
| **Plain HTTPS** between gateway and server, no MQTT | One kind of connection to secure, and one server to run | A gateway asks for news every 30 seconds instead of being told |
| **SQL written by hand**, no ORM | What you read is what runs. Row-level security stays visible | Some repetition |

## Rules that must stay true

Break one of these and a school's data can leak. Each has a test.

1. **The school comes from the session.** Never from a request, a header or an address.
2. **All school data goes through `inSchool()`** (`src/server/db.ts`).
3. **No waiting inside `compute()`** (`src/server/schools.ts`). For that moment, shared lookup tables hold one school's names. If the code paused there, another school's request could read them. `compute()` refuses code that waits.
4. **Every new table** has `school_id`, a row-level security policy, and links that include `school_id`.
5. **Every new API address** is listed in `tests/unit/access.test.mjs` with who may use it.
6. **The app never connects as the database's owner.**
7. **A device can say "occupied", never "empty".** Only a named person can ([secure-mode.md](secure-mode.md)).
8. **A finished bathroom pass loses its student.** `src/server/bathroom-privacy.ts`, and the database refuses it too.
9. **No table, message or log gets a field for a picture, a camera's address or a track number.**

## Working on it

```bash
docker compose up -d
```

```bash
npm install && cp .env.example .env.local && npm run db:migrate && npm run dev
```

Before each commit:

```bash
npx tsc --noEmit && npm run lint && npm run test:unit
```

| To change | Start in |
|---|---|
| A sentence on a screen | `src/views` or `src/components`: search for the sentence |
| When a pass is allowed | `src/lib/policy.ts`, `src/lib/auto-approval.ts` |
| What a role sees | `src/server/snapshot.ts` |
| What a role may do | `COMMAND_ROLES` in `src/lib/commands.ts`, then `src/server/commands.ts` |
| A new setting | `Settings` in `src/lib/types.ts`, its check in `src/server/validate-settings.ts`, its screen in `src/views/settings.tsx` |
| What an area's answer is | `src/lib/areas.ts` |
| What a camera can be used for | `src/lib/cameras.ts`, `edge/realpass_edge/modules` |
| What a device may send | `edge/contract`, `src/lib/edge-contract.ts`, and the gateway, together |
| The database | A **new** file in `db/migrations`. Never edit one that has run anywhere |

More: [database.md](database.md), [api.md](api.md), [authentication.md](authentication.md), [multi-tenancy.md](multi-tenancy.md), [deployment.md](deployment.md).
