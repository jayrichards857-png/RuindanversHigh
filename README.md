# RealPass

**School movement management.** RealPass is a prototype of a digital hall-pass product for schools. It has two parts:

- a **public website** (home, platform, how it works, pricing, request a demo), and
- an **interactive demo** at `/demo`: students request passes, bathroom requests are approved automatically when there is room, teachers decide everything else, and administrators see the whole building.

> **Everything in the demo is fictional and simulated in your browser.** Ridgeline High School, its students and staff, the passes, Teacher Chat, the alerts and every camera and sensor reading are generated data. There is no backend, no login, no real camera or sensor, and no connection to any school system. The request-a-demo form does not send anything unless you connect it (see below).

---

## Quick start

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 for the website and http://localhost:3000/demo for the interactive demo. In the demo, use the role switcher in the top bar (the role menu on phones) to move between **Student**, **Teacher** and **Administrator**. All three roles share the same live state.

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run build:static` | Portable static site in `out/` (`index.html`, `pricing.html`, `demo.html` …) that works from any folder or sub-path |
| `npm run lint` | ESLint |
| `npm run test:unit` | Unit tests for automatic approval and the reducer (Node's built-in test runner, no extra packages) |
| `npm run test:e2e` | Browser checks against a server on port 3000 (needs Playwright with Chromium installed) |

Requires Node 20.9 or newer (`test:unit` needs Node 22.18+ for built-in TypeScript type stripping).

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

Without configuration the form **does not send anything**. It validates the fields, keeps the request in the visitor's browser (`localStorage`, key `realpass-demo-requests`) and tells the visitor plainly that it was not sent, with a button to copy the details.

To deliver requests, set an endpoint that accepts a JSON `POST` at build time:

```bash
NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT=https://your-endpoint.example/demo-requests npm run build
```

The body is `{ school, email, role, enrollment, notes, submittedAt }`. The form shows "Request sent" only when the endpoint answers with a 2xx status. Anything you connect it to (a CRM form handler, a serverless function) should add spam protection and its own privacy notice.

---

## Automatic bathroom approval

The central rule of the request flow (`src/lib/auto-approval.ts`):

1. **Rules first.** Closures, blackout minutes, daily limits, class and school limits and the bathroom's own approval setting are checked by the policy engine.
2. **Room inside.** The anonymous occupancy estimate is compared with the bathroom's "people inside at most" limit.
3. **Decision.** Room and trusted count: the pass starts immediately ("Approved automatically"). Full: the request goes to the teacher with the reason "Bathroom full: your decision", or the student is told to wait, as configured.
4. **Never guess.** If the count is missing, the feed is paused, or accuracy is below the required level, RealPass never treats the bathroom as empty. The fallback is configurable: *teacher decides* (default) or *pass limits only*.

The student sees the outcome before sending. Administrators configure it in **School Settings → Bathrooms → Automatic bathroom approval** (on/off, when full, when the sensor is unsure, accuracy needed, whether staff can approve a full bathroom) and per bathroom with **Manage** on the Bathrooms page. Every change asks for a reason and is saved in the change history.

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

### Administrator

Five navigation groups, each with its own sub-pages:

| Group | Pages |
| --- | --- |
| Overview | Needs attention, Announcements, Teacher Chat |
| Passes and Alerts | Active passes, Alerts (both with **Check a pass code**) |
| Bathrooms and Locations | Bathrooms (status table, **Manage** per bathroom, **Correct occupancy**, camera views, pause feed), Building and locations |
| School Settings | School info, Pass rules, Bathrooms, Demo and pause; under Advanced: Bell schedules, Permissions, Privacy |
| Advanced | A hub that links to Reports, Change history, Detailed policies, Student exceptions, Which rule applies?, Preview changes, Permissions, Bell schedules, Privacy and Building |

Plain-language names replace earlier jargon: *Which rule applies?* (policy inheritance), *Sensor accuracy* (occupancy confidence), *Correct occupancy* (sensor reconciliation), *Student exceptions* (individual overrides), *Follow-up alerts* (escalation), *Preview changes* (simulator), *Change history* (audit log), *Reports* (analytics). Nothing was removed: the six policy tabs and every settings section are still there, reorganized.

---

## Alerts

| Alert | Source | Example |
| --- | --- | --- |
| Overdue pass | Pass records | *Owen Park's bathroom pass is 4 minutes overdue.* |
| Return not confirmed | Pass records | *Return to class has not been confirmed.* |
| Bathroom congestion | Anonymous entrance counts | *Second-floor girls' bathroom is experiencing higher-than-normal activity.* |
| Traffic without matching passes | Anonymous entrance counts compared with pass records | *First-floor girls' bathroom: 24 entrance crossings in 30 minutes, but only 2 bathroom passes started there.* |
| Unusual pass activity | Pass requests | *Bathroom requests are higher than usual for Period 3.* |
| Unusual hallway traffic / Repeated unusual hallway traffic | Anonymous hallway counts | *Unusual hallway traffic detected near the east stairwell during Period 3.* |

**Traffic without matching passes** is raised only from trusted counts, says ordinary causes exist (staff, visitors, other bathrooms), offers **Ask staff to check** and **Check a pass code**, and states that it identifies no one and is not evidence of skipping.

Privacy rules every alert follows:

- Alerts about a named student come only from pass records, return confirmations or staff. Anonymous counts never name, identify or locate a student.
- Anonymous activity only suggests that an **area** may need staff attention.
- No cameras inside bathrooms, no facial recognition, gait or voice identification, or any biometric tracking. No vaping detection.
- Elapsed pass time does not establish where a student is. RealPass never accuses anyone or takes disciplinary action automatically.

---

## Bathrooms and cameras

Seven bathrooms on three floors, watched (in simulation) by three hallway cameras that look at the entrances from public hallways. The Bathrooms page carries the banner **SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION.** Dots crossing a count line are anonymous; doorways are hatched and labeled **NOT MONITORED**. Each bathroom shows availability, active passes, estimated people inside with its **sensor accuracy**, busy level, passes this period, **Correct occupancy** and **Manage** (open/close with a reason, people-inside limit, pass time limit, passes at once, automatic approval).

---

## Demo controls

The **Demo** menu in the header (every role) holds the persona, the simulated school clock, the **Demo guide**, **Pause simulation** and **Reset demo data**. The same controls are in School Settings → Demo and pause. State is saved in `localStorage`, so it survives a reload in the same browser.

---

## Tests

| Command | What it checks |
| --- | --- |
| `npm run test:unit` | 14 unit tests: approval with room, full (teacher or wait), unreliable or missing counts never treated as empty, pass-limits fallback, minimum accuracy, auto-approval off, teacher-only bathrooms, non-bathroom destinations, reducer outcomes, closed bathrooms, pass codes |
| `node tests/e2e/demo.cjs <url>` | Every role and shared state: library request → teacher approval → live pass → return; automatic approval with a paused sensor, with the pass-limits fallback and with auto-approval off; pass-code check; bathroom Manage (close, reopen); cameras and occupancy correction; chat; admin groups; Advanced deep links; pause; persistence and reset; no console errors |
| `node tests/e2e/site.cjs <url>` | Every website page and link, screenshots, CTAs, pricing values and labels, no invented testimonials, form validation and the honest "not sent" result, mobile menu, no overflow at 320–1440 px |
| `node tests/e2e/mobile.cjs <url>` | Phone navigation and menus, request and approve on a phone, admin groups on a phone, and every view of every role at 320, 390, 768, 1280 and 1440 px |

Add `--static` and point the URL at a served copy of `out/` to test the static export, for example from a nested folder.

---

## What is real and what is not

| Works in this prototype | Not included |
| --- | --- |
| Every button, tab, filter, timer, approval, alert action, chat message, count correction, pause and reset described above, tested in a browser | A server, a database, or sync between devices |
| Shared state across the three roles in one browser, saved across reloads | Login, accounts or real permissions |
| Automatic approval logic and its safe fallbacks | Real cameras, sensors or any certified hardware |
| A rules-based "AI" that generates alerts from simulated data | A machine-learning model |
| The website and the request form's validation | Delivery of demo requests (until an endpoint is configured) |

---

## Tech

Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4 and lucide-react. Website pages are in `src/app/(site)/` with shared pieces in `src/site/`; the demo is `src/app/demo/`. Demo state lives in one reducer (`src/state/demo.tsx`, `src/lib/reducer.ts`). Automatic approval is `src/lib/auto-approval.ts`, the simulated AI `src/lib/ai.ts`, the chat script `src/lib/chat-sim.ts`, and the camera drawing `src/components/camera-view.tsx`.
