# API

Every address the HallTempo server answers. The screens use the same ones; there is no hidden second API. `tests/unit/access.test.mjs` checks each of them, and fails when one is missing from this page.

## Rules for all of them

| | |
|---|---|
| **Format** | JSON in and out. An error is `{"error": "A sentence people can understand."}` |
| **Who is asking** | The `rp_session` cookie. The server looks up the person, their role and their **school** from it. A school in the request is ignored |
| **Changing something** | `POST` with the header `x-realpass: 1`, from HallTempo's own address. Otherwise 403. This stops other websites from acting in someone's name |
| **Never cached** | Every answer has `cache-control: no-store` |

| Status | Meaning |
|---|---|
| 400 | Something in the request is missing or wrong |
| 401 | Not signed in, or the session ended. `code: "two-step-setup"` with 403 means: set up two-step sign-in first |
| 403 | This role may not do this. `code: "confirm"`: type your password again |
| 404 | Doesn't exist **at this school**. Another school's record gives the same answer |
| 409 | Not possible right now, for example the bathroom is full or somebody else was faster |
| 410 | A one-time link was used, replaced or is too old |
| 413 | Too large (64 KB; files with people 2 MB) |
| 429 | Too many tries. `retry-after` says how many seconds to wait |
| 5xx | The server's fault, or a service it needs. No details in the answer; they are in the server's log |

## Before signing in (anyone)

| Address | What it does |
|---|---|
| `GET /api/health` | `{"ok":true}`, or 503 when the database isn't ready. For uptime checks |
| `GET /api/session` | Whether someone is signed in: name, role, school. Also whether this server has the demo schools |
| `GET /api/schools/lookup` | `?code=`: the school's name and the ways to sign in. Gives no access |
| `POST /api/auth/login` | `{code, email, password}`. Sets the cookie, or answers `{needCode, challenge}` when two-step sign-in is on |
| `POST /api/auth/verify` | `{challenge, code}`: the second step, with a code from the app or a recovery code |
| `POST /api/auth/logout` | Ends this session |
| `POST /api/auth/forgot` | `{code, email}`: emails a reset link. The same answer whether or not the account exists |
| `POST /api/auth/reset-preview` | `{token}`: whose link this is |
| `POST /api/auth/reset` | `{token, password}`: sets a new password and signs out every device |
| `POST /api/auth/start` | `{provider: "google" \| "clever", code}`: the address there to go to ([google.md](google.md), [clever.md](clever.md)) |
| `GET /api/auth/google/callback` | Google sends the browser back here. Answers with a redirect |
| `GET /api/auth/clever/callback` | The same for Clever. Also where people arrive who click HallTempo on Clever's own page |
| `POST /api/auth/link` | `{password}`: links the Google account the browser just came back with |
| `POST /api/invitations/preview` | `{token}`: which school and role an invitation is for |
| `POST /api/invitations/accept` | `{token, name, password}`: joins the school and signs in |
| `POST /api/page-error` | A page crashed in the browser. Emails and numbers are blanked before it goes to the log |
| `GET /api/demo/schools` | The fictional schools. An empty list when they are off |
| `POST /api/demo/enter` | `{code, role}`: opens a fictional school. Never a real one |

## Everyone who is signed in

| Address | What it does |
|---|---|
| `GET /api/state` | Everything this person may see of their school, and nothing else (`src/server/snapshot.ts`). Send `x-realpass-have: <version>` to get only the time when nothing changed |
| `POST /api/commands` | One change to the school; see below |
| `GET /api/account` | Your own account: two-step sign-in, linked accounts, devices |
| `POST /api/account/password` | `{password, next}`. Signs you out everywhere else |
| `POST /api/account/two-step` | `{action: "start" \| "confirm" \| "new-codes" \| "off", …}` |
| `POST /api/account/sessions` | `{id}` ends one sign-in, `{}` all others |
| `POST /api/account/unlink` | `{provider, password}`: stop signing in with Google |
| `POST /api/demo/switch-role` | `{role}`. Demo schools only |

## Administrators, for their own school

| Address | What it does |
|---|---|
| `GET /api/members` | People who can sign in |
| `POST /api/members/edit` | `{id, firstName, lastName, …}`: correct someone's details |
| `POST /api/members/remove` | `{id}`: they are out at once; their past passes stay |
| `POST /api/members/help` | `{id, action: "reset-link" \| "sign-out" \| "two-step-off" \| "unlink", password}` |
| `POST /api/members/links` | `{ids}`: sign-in links for people who never signed in |
| `GET /api/invitations` | Open invitations |
| `POST /api/invitations` | `{email, role, name, …}`: a one-time link, shown once |
| `POST /api/invitations/revoke` | `{id}` |
| `POST /api/roster` | `{action: "preview" \| "apply", people, expect}`: many people from a file |
| `GET /api/connections` | Whether Google is connected, and how updates went |
| `POST /api/connections` | `{provider: "google" \| "clever", action: "connect" \| "sign-in" \| "preview" \| "apply" \| "disconnect", …}` |
| `GET /api/reports` | `?days=`: pass numbers per day |
| `GET /api/access-log` | `?before=`: who signed in, tried to, or was given access |
| `POST /api/students/export` | `{id, password}`: everything held about one student |
| `POST /api/students/erase` | `{id, confirmName, password}`: erases one student. Can't be undone |
| `GET /api/devices` | Doorway counters |
| `POST /api/devices` | `{name, facilityIds}`: a new one. Its key is shown once |
| `POST /api/devices/revoke` | `{id}`: the key stops working |

## Doorway counters (a device key, not a person)

| Address | What it does |
|---|---|
| `POST /api/hardware/occupancy` | `Authorization: Bearer rpd_…` and `{facilityId, events: [{direction: "entry" \| "exit", at}]}`. Directions and times only. Anything else, such as a picture or a name, is refused |

## Commands

`POST /api/commands` with `{"type": "…", …}`. The answer is the person's new view. The full shape of each is in `src/lib/commands.ts`; who may send it is in `COMMAND_ROLES` in the same file, and what it may touch in `src/server/commands.ts`.

| Who | Commands |
|---|---|
| Student | `request-pass`, `cancel`, `return`, `answer-info` (their own pass) |
| Teacher and administrator | `approve`, `deny`, `request-info`, `end-pass`, `verify`, `extend`, `hold`, `alert`, `ask-staff-to-check`, `add-exception`, `set-coverage`, `end-coverage`, `chat-send`, `chat-read`. Teachers: their own class only, and only what the school's permissions allow |
| Administrator | `update-settings`, `update-policy`, `publish-announcement`, `withdraw-announcement`, `revoke-exception`, `review-exception`, `correct-occupancy`. Teachers may use `update-settings` for their own class limit |
| Hall monitor | `report` |
| Everyone | `mark-read`, `visit` |
| Demo schools only | `set-paused`, `reset-demo` |

## Adding one

1. Make `src/app/api/NAME/route.api.ts`. Copy a short one, such as `devices/revoke`: `handle()` around it, `checkSameSite()` first for a `POST`, then `requireSession()`.
2. Do the work inside `asAdmin()` or `inSchool()` (`src/server/accounts.ts`, `db.ts`), so it can only reach the person's own school.
3. Add it here and to the list in `tests/unit/access.test.mjs`.
