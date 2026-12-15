# RealPass

**Simple school movement management.** RealPass is a working prototype of a digital hall-pass app for schools: students request a pass in three taps, teachers approve in one, and administrators can see what's happening in the building at a glance.

> **Everything here is fictional and simulated in your browser.** Ridgeline High School, its students and staff, the passes, the Teacher Chat conversation, the AI alerts, and every camera and sensor reading are generated data. There is no backend, no login, no real camera, and no connection to any school system.

---

## Quick start

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Use the role switcher in the top bar (the role menu on phones) to move between **Student**, **Teacher** and **Administrator**. All three roles share the same live state.

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run build:static` | Portable static site in `out/` that works from any folder or sub-path |
| `npm run lint` | ESLint |

Requires Node 20.9 or newer.

---

## The demo scenario

Ridgeline High School, Tuesday, **10:02 AM, Period 3**. You are:

- **Jordan Rivera** (student, Biology with Mr. Okafor, Room 214)
- **Mr. Okafor** (teacher)
- **Dr. Marsh** (assistant principal, administrator)

Other classes send, approve and return passes in the background, staff post in Teacher Chat now and then, and simulated AI alerts appear at a believable pace.

---

## What each role sees

### Student

- **Home:** big tiles for the 7 bathrooms (boys', girls' and gender-neutral, by floor) and for the nurse, main office, library and counseling. Each tile shows the time limit and how busy that place is.
- **Three clicks to request:** tap a tile, pick a reason, tap **Send request**.
- While waiting: approval status and **Cancel request**. Once approved: a live pass with a countdown and **I'm back in class**.
- If a pass runs long, the pass says so plainly. There is no accusation or penalty.
- **Urgent access** for health or safety skips approval and ordinary limits.
- Today's passes, full history, and the school's pass rules.

### Teacher

- **Home:** *Waiting for you* (approve, ask or deny right on the tile), *Out of class* with live timers, *Back from a pass* (confirm the student returned), and the class list.
- **Passes:** the whole school's active passes, with filters.
- **Chat:** the shared Teacher Chat (see below).
- **My Class:** roster, accommodations and class announcements.

### Administrator

- **Home:** *Good morning, Dr. Marsh.*, then four numbers: **Students out of class**, **Overdue passes**, **Active bathroom passes** and **Busy bathrooms**. Each one opens the page behind it.
- **Needs attention:** at most four items (overdue passes, unconfirmed returns, bathroom congestion, AI alerts). Each has a one-line explanation, where it came from, a main action (*Check on pass*, *Confirm return*, *Ask staff to check*, *View bathrooms*), **Acknowledge**, **Resolve** (a note is required), and **Why am I seeing this?**
- Bottom and top navigation: **Home · Passes · Alerts · Bathrooms · More**. **More** holds Teacher Chat, Analytics, Building settings, Policies, Audit log, Announcements and Settings.

---

## Teacher Chat

One school-wide conversation for teachers and administrators. Students cannot see it.

- Names, initials, roles and timestamps, with history that persists in the browser.
- An unread badge on the Chat tab and chat notifications in the bell, plus a **New** divider where unread messages start.
- **Enter** sends and **Shift+Enter** adds a new line.
- Administrators can tick **Post as staff announcement**. Announcements appear as distinct cards in the chat and in the Announcements page.
- Other staff members are simulated: they post from a fixed script every couple of minutes and sometimes reply to you. **Ask staff to check** on an alert posts a request in the chat, and a nearby teacher replies.

**Limitation:** there is no login. "Teachers and administrators only" is enforced by the role switcher, not by authentication, and messages never leave your browser.

---

## Alerts and the simulated AI

| Alert | Source | Example |
| --- | --- | --- |
| Overdue pass | Pass records | *Jordan Rivera's bathroom pass is 8 minutes overdue.* |
| Return not confirmed | Pass records | *Jordan Rivera's return to class has not been confirmed.* |
| Bathroom congestion | Anonymous entrance counts | *Second-floor girls' bathroom is experiencing higher-than-normal activity.* |
| Unusual pass activity | Pass requests | *Bathroom requests are significantly higher than the usual rate for Period 3.* |
| Possible unauthorized movement | Anonymous hallway counts | *Unusual hallway traffic detected near the east stairwell during Period 3.* |
| Possible skipping pattern | Anonymous hallway counts | *Repeated unexplained hallway activity detected near the second-floor stairwell.* |

How the simulated AI behaves:

- It runs only during class periods, avoids the first and last minutes of a period, keeps at most two anonymous-activity alerts open, and waits several minutes between them, so alerts don't flood the screen.
- Anonymous alerts resolve on their own after 20 minutes if nobody acts.
- Every action (acknowledge, assign, resolve, reopen, note) is written to the audit log.

Privacy rules the alerts follow:

- **Alerts about a named student come only from pass records, return confirmations or staff.** Anonymous camera or hallway counts never name, identify or locate a student.
- Anonymous activity only suggests that an **area** may need staff attention. It never establishes misconduct.
- No facial recognition, gait recognition, voice identification or biometric tracking. No vaping detection.
- Elapsed pass time does not establish where a student is, and RealPass never takes disciplinary action automatically.

---

## Bathrooms

| Floor | Bathrooms | Simulated camera |
| --- | --- | --- |
| 1 | Boys', girls' | CAM-1E, east hall |
| 2 | Boys', girls' | CAM-2E, center hall |
| 3 | Boys', girls', gender-neutral | CAM-3E, west hall |

The **Bathrooms** page shows:

- A banner: **SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION.** *All camera visuals and readings are simulated. No real cameras, images or student data are being used.*
- **Right now:** for each bathroom, its availability, active passes against the limit, estimated people inside against capacity (with a confidence level), Normal / Busy / Congested status, passes this period, and **Correct count** (a staff walkthrough count, logged in the audit log).
- **Hallway camera views:** three drawn, fixed-perspective hallway scenes. Each shows lockers, ceiling lights, the bathroom doorways with their signs, and a glowing count line at each entrance. Anonymous dots cross the line (blue going in, yellow coming out). Doorways are hatched and labeled **NOT MONITORED**. No people, faces or images are drawn.
- **Bathroom passes by period today**, counted from pass requests, with unusually busy periods highlighted.
- What is monitored (the three cameras and three hallway counters) and what is not (everything else, including all bathroom interiors).

Passes and occupancy are measured separately and are never assumed to match. A pass is not proof that someone is in a bathroom.

In **Building settings**, administrators can rename, enable, disable, close and reopen bathrooms, and set each one's time limit and maximum simultaneous passes. Each bathroom's occupancy capacity and the busy and congested thresholds are in **Settings → Facilities**. **Limitation:** the set of 7 bathrooms and 3 cameras is fixed in code. You cannot add a new bathroom or floor from the UI.

---

## Demo controls

- **Pause simulation** (header button on large screens, the **More** menu, or Settings → Demo controls) stops new simulated activity: background passes, AI alerts, chat messages and camera counts. **The school clock and pass timers keep running**, and anything the simulation already scheduled (such as a simulated teacher's decision on a pending request) still happens.
- **Pause camera feed** on the Bathrooms page stops only the camera counts. Confidence then drops to *Insufficient data*.
- **Simulated AI alerts** can be turned off in Settings → Demo controls. Pass-record alerts (overdue, return not confirmed) stay on.
- **Reset demo data** (More menu or Settings) restores the starting scenario at 10:02 AM.
- State is saved in `localStorage`, so it survives a reload in the same browser. Another browser or device starts its own separate copy.

---

## Analytics

Six charts over the last 5 days, 4 weeks or 12 weeks of fictional history: daily passes, passes by period, bathroom passes by bathroom and period, the destination mix, passes past their time limit, and bathroom busyness by period. Every chart has a table view and CSV export.

---

## What is real and what is not

| Works in this prototype | Not included |
| --- | --- |
| Every button, tab, filter, timer, approval, alert action, chat message, count correction, pause and reset described above, tested in a browser | A server, a database, or sync between devices |
| Shared state across the three roles in one browser | Login, accounts or real permissions |
| Persistence across reloads (`localStorage`) | Real cameras, sensors or any device connection |
| A rules-based "AI" that generates alerts from simulated data | A machine-learning model |
| | Push, email or SMS notifications |

---

## Tech

Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4 and lucide-react. All state lives in one reducer (`src/state/demo.tsx`, `src/lib/reducer.ts`). The simulated AI is in `src/lib/ai.ts`, the chat script in `src/lib/chat-sim.ts`, and the camera drawing in `src/components/camera-view.tsx`.
