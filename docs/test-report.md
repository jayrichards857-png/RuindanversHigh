# Test report

The last complete run, 30 December 2026, on synthetic data only. Repeat it with the commands below.

| | Checks | Result |
|---|---|---|
| Unit and database tests (`npm run test:unit`) | 279 | 279 passed |
| Browser tests on the real server (`npm run test:e2e`) | 440 | 440 passed |
| Browser tests on the offline preview (`npm run test:e2e -- --static`) | 184 | 184 passed |
| Types (`npx tsc --noEmit`) and style (`npm run lint`) | | No errors |
| Known holes in packages (`npm audit`) | | 0 |
| Keys and passwords in the code and its whole history (`gitleaks`) | | No real ones. One exception on the list: the example key printed in the two-step standard (RFC 6238), used by a test |

**What this means:** what we thought of testing works. **What it doesn't mean:** that HallTempo is secure or free of mistakes. The tests come from the same author as the code.

## Unit and database tests

They run the real server code on a real PostgreSQL database. Nothing is faked except Google, Clever and the mail server.

| File | Tests | What it tries |
|---|---|---|
| `access` | 14 | Every API address and command: each role, other websites, nonsense, database attacks, another school |
| `account` | 28 | Passwords, reset links, email, two-step sign-in, sessions |
| `auto-approval` | 14 | When a bathroom pass is approved by itself |
| `backend` | 29 | From sign-in to a finished pass, for each role |
| `clever` | 30 | Connecting only your own school, signing in, emails that prove nothing, forged links, half lists. Against a stand-in |
| `concurrency` | 12 | Several servers and people at the same moment |
| `google` | 29 | Connecting, signing in, forged answers, bringing people in, disconnecting. Against a stand-in |
| `import` | 1 | Moving from the old SQLite file |
| `isolation` | 16 | Schools kept apart, asked directly in the database |
| `operations` | 11 | Clean-up, encrypted backups, real restores, export, erase |
| `clever-example` | 3 | The example of the Clever page in demo schools: made-up people, and no request to anybody |
| `places` | 3 | Bathrooms separated by gender. The demo opens during class on every weekday |
| `reports` | 7 | Real numbers only, safe spreadsheets, the setup list |
| `roles` | 9 | What hall monitors and teachers may see |
| `roster` | 28 | Adding many people: files, preview, what a list can never do |
| `security` | 24 | History that can't be changed, races, headers, cookies |
| `signin` | 11 | Guessing passwords, a class joining at once |
| `watch-areas` | 10 | The simulated hallway cameras: anonymous, never in bathrooms |

## Browser tests

A real Chromium browser clicks through the app like a person.

| Suite | Server | Preview | What it does |
|---|---|---|---|
| `security` | 39 | | Attacks two running servers; scripts typed into names and messages, seen by each role |
| `schools` | 73 | | Several schools, a new real school, all administrator pages |
| `accounts` | 42 | | Joining, passwords, emails, two-step sign-in, erasing records |
| `setup` | 28 | | A new school from the first link to the first pass |
| `google` | 31 | | Connecting Google and signing in with it. Against a stand-in |
| `clever` | 27 | | Connecting Clever, choosing the school, signing in with it, also from Clever's own page. Against a stand-in |
| `demo` | 73 | 73 | Every role in a demo school, and the example of the Clever page |
| `monitor` | 16 | | The hall monitor's screen |
| `site` | 90 | 90 | Every page of the website, and the demo videos |
| `mobile` | 21 | 21 | Every screen of every role, from 320 to 1440 pixels wide |

## Load

`tests/load.mjs`, before the last package updates: 2,500 people with open screens on **one** server process, on a 4-core machine that also ran the database and the test. Half of the refreshes took under 12 ms, 95% under 71 ms, no errors.

## Not tested

- The real Google and Clever, a real email provider, a real doorway counter
- A public domain with its own certificate; a managed database; any particular hosting company
- Safari and Firefox. Only Chromium was used
- Screen readers by a person who uses one. The tests find most buttons and fields by their labels, which is only part of it. **Color contrast wasn't measured**
- A flood of requests, or an attack by someone independent
- Weeks of real use

## How to repeat it

```bash
docker compose up -d
```

```bash
npm ci && npm run build && npm run test:unit
```

```bash
npm run test:e2e
```

```bash
npm run build:static && npm run test:e2e -- --static
```

GitHub does all of this on every push (**Actions** tab).
