# Test report

The last complete run, 22 December 2026, on synthetic data only. Repeat it with the commands below.

| | Checks | Result |
|---|---|---|
| Unit and database tests (`npm run test:unit`) | 332 | 332 passed |
| Browser tests on the real server (`npm run test:e2e`) | 492 | 492 passed |
| Browser tests on the offline preview (`npm run test:e2e -- --static`) | 158 | 158 passed |
| The gateway by itself (`cd edge && pytest`) | 115 | 115 passed |
| Types (`npx tsc --noEmit`) and style (`npm run lint`) | | No errors |
| Known holes in packages (`npm audit`, `pip-audit`) | | 0 |
| Keys and passwords in the code and its whole history (`gitleaks`) | | No real ones. Two exceptions on the list: the example key printed in the two-step standard (RFC 6238), and a made-up camera name that looks like a key. Both are only in tests |

**What this means:** what we thought of testing works. **What it doesn't mean:** that RealPass is secure or free of mistakes. The tests come from the same author as the code.

## Unit and database tests

They run the real server code on a real PostgreSQL database. Nothing is faked except Google, Clever and the mail server.

| File | Tests | What it tries |
|---|---|---|
| `access` | 14 | Every API address and command: each role, other websites, nonsense, database attacks, another school |
| `account` | 26 | Passwords, reset links, email, two-step sign-in, sessions |
| `areas` | 25 | Gateways and cameras: signing up, confirming views, what can't be switched on, blocked and lost cameras. The five answers, who may say "empty" and when it ends. Secure Mode |
| `auto-approval` | 14 | When a bathroom pass is approved by itself |
| `backend` | 29 | From sign-in to a finished pass, for each role |
| `bathroom-privacy` | 6 | A finished bathroom pass loses its student everywhere, and the database refuses to keep one |
| `building` | 7 | Floors, bathrooms and areas a school can change; nothing in use can vanish; private places can't be areas |
| `clever` | 30 | Connecting only your own school, signing in, emails that prove nothing, forged links, half lists. Against a stand-in |
| `concurrency` | 12 | Several servers and people at the same moment |
| `contract` | 4 | The server and the gateway mean the same: every example message, good and bad, against both |
| `google` | 29 | Connecting, signing in, forged answers, bringing people in, disconnecting. Against a stand-in |
| `import` | 1 | Moving from the old SQLite file |
| `isolation` | 16 | Schools kept apart, asked directly in the database |
| `operations` | 11 | Clean-up, encrypted backups, real restores, export, erase |
| `places` | 2 | Bathrooms separated by gender |
| `reports` | 7 | Real numbers only, safe spreadsheets, the setup list |
| `roles` | 9 | What hall monitors and teachers may see |
| `roster` | 28 | Adding many people: files, preview, what a list can never do |
| `security` | 24 | History that can't be changed, races, headers, cookies |
| `sensors` | 17 | Counts that arrive twice, late, in the wrong order or at the same moment; heartbeats; test mode; changing keys |
| `signin` | 11 | Guessing passwords, a class joining at once |
| `watch-areas` | 10 | The simulated hallway cameras: anonymous, never in bathrooms |

## The gateway

They run on Python 3.10, 3.12 and 3.13. Real: the RTSP connection, the H.264 stream, FFmpeg, SQLite, ONNX Runtime, HTTPS for the setup page. Stand-ins: the camera, the model (a tiny one that finds drawn figures), and RealPass, which fails on purpose.

| File | Tests | What it tries |
|---|---|---|
| `test_ai` | 33 | Counting across lines and in areas with a detector that makes mistakes; people who pass each other on the line; engines that are fast and wrong; covered, dark, frozen and turned cameras; models that are damaged or have no licence |
| `test_store`, `test_contract` | 34 | Encrypted passwords, messages that survive a power cut, every message against its schema |
| `test_cameras` | 17 | Live streams: wrong password, lost connection, a camera that stops; ONVIF; answers made to attack |
| `test_gateway` | 15 | A day in its life: no internet, a setup taken back, a key renewed, one broken camera next to a good one |
| `test_setup_page` | 10 | Signing in, sessions that end, other websites, odd requests, cameras saved only after a picture arrived, HTTPS only |
| `test_privacy` | 6 | **No picture on a disk, in a log or in a message.** No address, no password, no track number |

Also done once, by hand:

- **The gateway's files were watched by the operating system** (`strace`) while it read a live stream: only settings, the encrypted passwords, the message queue and the model were written.
- **140 starts and stops** with a live stream, after an earlier version had crashed in 2 of 60. All clean.
- **The trained RF-DETR Nano on a real video** with people, live through the whole gateway. 68 of 73 people found; 50 of 50 line crossings, none invented. One easy outdoor video, so read [what it doesn't show](hardware.md#what-one-video-showed) first.
- **The same people as RF-DETR's own code** finds in the same pictures.

**What that test found.** Until then, a check with an untrained model had looked fine. With the trained one, OpenVINO found only 19 of the 73 people, without an error, and two people passing each other right on a line were often miscounted. Now the gateway compares every fast engine with the processor and refuses it if they disagree, and it follows people by direction, too. Both have tests.

## Browser tests

A real Chromium browser clicks through the app like a person.

| Suite | Server | Preview | What it does |
|---|---|---|---|
| `security` | 39 | | Attacks two running servers; scripts typed into names and messages, seen by each role |
| `schools` | 73 | | Several schools, a new real school, all administrator pages |
| `accounts` | 39 | | Joining, passwords, emails, two-step sign-in, erasing records |
| `setup` | 28 | | A new school from the first link to the first pass |
| `google` | 30 | | Connecting Google and signing in with it. Against a stand-in |
| `clever` | 27 | | Connecting Clever, choosing the school, signing in with it, also from Clever's own page. Against a stand-in |
| `cameras` | 37 | | Connecting a gateway, confirming views, uses, test mode, earlier setups, by an administrator |
| `secure` | 17 | | Secure Mode for each role: all five answers, the ten minutes, a drill, a lost connection |
| `gateway` | 28 | | The real gateway program, a stand-in camera with a live stream, and a real RealPass: from the sign-up code to the number on the screen |
| `demo` | 62 | 62 | Every role in a demo school |
| `monitor` | 16 | | The hall monitor's screen |
| `site` | 75 | 75 | Every page of the website |
| `mobile` | 21 | 21 | Every screen of every role, from 320 to 1440 pixels wide |

## Load

`tests/load.mjs`, before the last package updates: 2,500 people with open screens on **one** server process, on a 4-core machine that also ran the database and the test. Half of the refreshes took under 12 ms, 95% under 71 ms, no errors.

## Not tested

- The real Google and Clever, a real email provider
- **Everything that needs hardware:**
  - a real IP camera, a DVR, an encoder, or an analog camera behind one
  - a real doorway sensor
  - an NVIDIA graphics card or a Jetson: CUDA, TensorRT and the Jetson image were never run or even built
  - H.265 and MJPEG streams; finding cameras in a real network
  - many cameras at once on one computer, for days
- **How well it counts in a real hallway.** Only one outdoor video with a few people was tried
- The list and what to try first: [hardware.md](hardware.md)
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
REALPASS_EDGE_PYTHON=edge/.venv/bin/python npm run test:e2e
```

The first part of that line is for the `gateway` suite. Without it that one is left out, and says so. Setting it up: [edge/README.md](../edge/README.md).

```bash
npm run build:static && npm run test:e2e -- --static
```

GitHub does all of this on every push (**Actions** tab).
