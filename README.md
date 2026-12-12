# PassSmart

**Intelligent School Movement Management**: a working prototype of a digital hall-pass and building-movement platform for schools.

PassSmart covers digital passes (request, approve, track, and return) and adds simulated, privacy-first bathroom analytics. Administrators can see congestion building up before it becomes a problem.

> **Everything in this prototype is fictional and simulated in the browser.** Ridgeline High School, its students, staff, passes, and every sensor reading are generated data. There is no backend, no login, no real camera, and no network connection to any device.

---

## Quick start

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Use the role switcher in the top bar to move between **Student**, **Teacher**, and **Administrator**. All three roles share the same live state.

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run build:static` | Portable static site in `out/` that works from any folder or sub-path (see [Static hosting](#static-hosting)) |
| `npm run lint` | ESLint |

Requires Node 20.9 or newer.

---

## The 10-step demo

Open **Demo guide** in the top bar. Its checklist ticks itself off as you go, and each step has a **Go** button.

1. As the **student** (Jordan Rivera), choose **Request a Pass**, pick *Second-floor bathroom* and a reason, and submit.
2. The request shows as **Pending** with a countdown.
3. Switch to **Teacher** (Mr. Okafor). The request appears under *Incoming requests*.
4. Click **Approve**. You can also deny with a reason.
5. Switch back to **Student**. The approved pass is live, with a running timer.
6. Switch to **Administrator**. The pass appears in the command center's active-pass list and activity feed.
7. Open **Bathroom Intelligence** to see the three simulated entrance-camera panels, occupancy estimates, congestion levels, and insights.
8. Open **Analytics** for floor usage, period activity, peak-congestion heatmap, duration statistics, and trends.
9. Visit **Active Passes** and **Settings** in each role.
10. As the student, tap **I'm back in class**. The teacher can then confirm the return.

**Reset demo** (the circular-arrow button in the top bar, or Settings → Demo controls) restores the starting state. Progress is saved in `localStorage`, so a reload keeps your place.

If you don't switch roles in time, a simulated teacher answers the student's request after 30 seconds. You can change or switch this off in **Settings → Demo controls** to always approve by hand.

---

## What each role sees

| Section | Student | Teacher | Administrator |
| --- | :-: | :-: | :-: |
| Dashboard | ✓ | ✓ | ✓ (command center) |
| Request a Pass | ✓ | | |
| Active Passes | ✓ (own history) | ✓ (own class) | ✓ (whole building) |
| Bathroom Intelligence | | | ✓ |
| Analytics | | | ✓ |
| Settings | ✓ | ✓ | ✓ |

- **Student:** destination tiles with live availability, pass requests with reason and note, pending, approved, denied, expired, and cancelled states, a live digital pass with a timer, and pass history.
- **Teacher:** incoming requests with approve or deny (with reasons), students out now, overdue and unverified returns, destination capacity, the class roster, and a per-class pass limit.
- **Administrator:** KPIs, three-floor bathroom monitoring (normal, busy, or congested), a building movement map, alerts and insights, every active pass sorted overdue-first, the activity feed, a filterable pass table, school-wide pass policies, and facility capacity and congestion thresholds.

---

## Privacy design for camera analytics

The bathroom analytics are designed around strict limits. All of them are enforced in the simulation and stated in the interface:

- **Entrance zones only.** Each simulated camera represents a public hallway view of a bathroom *entrance*. No camera is depicted or simulated inside a bathroom. The schematic labels the doorway *Interior not monitored*.
- **No facial recognition and no biometric identification.** Nothing detects, stores, or compares faces, gait, body, or voice.
- **Anonymous aggregate events only.** The only outputs are entry and exit events, plus occupancy estimated as entries minus exits within a capacity cap.
- **Never linked to students.** Camera counts are never matched to passes, schedules, or student records. Pass duration and physical occupancy are shown as separate measures, and the Analytics page explains why they differ.
- **Clearly labeled.** Every camera view carries the banner **"SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION."**

Vaping detection is intentionally not part of this prototype.

---

## How the simulation works

- **School clock.** Opening the demo starts a simulated school day at 10:02 AM in Period 3. On weekends it replays the previous Friday. The bell schedule (P1–P7 plus lunch) drives demand.
- **Passes.** A pure reducer (`src/lib/reducer.ts`) handles request, decide, cancel, return, verify, and a one-second tick (simulated teacher decisions, request expiry, and overdue detection). Background classes create and end their own passes so the building feels alive.
- **Facility counts.** Arrivals follow a Poisson process scaled by time of day (passing periods and lunch are busier). Visit lengths are log-normal, and occupancy is capped at each facility's configured capacity. The second floor runs above its normal rate, so the *"Second-floor bathroom activity is above its normal level for this period."* insight appears in almost every session (about 99% in repeated simulation runs).
- **Insights.** These compare the last 30 minutes of anonymous entries with the expected volume for the same time of day. They flag unusual volume (≥ 1.2× expected) and congestion, and suggest a quieter floor.
- **History.** Analytics uses a deterministic generator for the previous 12 weeks, with pass records and facility counts generated separately.

---

## Architecture

- **Next.js 16** (App Router, Turbopack), **React 19**, **TypeScript**, **Tailwind CSS 4**, **lucide-react**, plus self-hosted Inter and Plus Jakarta Sans fonts.
- A single page with hash routing (`#dashboard`, `#request-pass`, `#active-passes`, `#bathroom-intelligence`, `#analytics`, `#preferences`). This keeps the app hostable as plain static files.
- The app renders client-side only, since all state lives in the browser. The demo needs no server or database.

```
src/
  app/          layout, page, global styles and design tokens
  components/   app shell, UI kit, charts, pass and facility components
  views/        student, teacher, admin, bathrooms, analytics, settings
  state/        demo provider (shared state, clock, simulators), hash router
  lib/          types, school data, seed, reducer, facility model, insights, analytics, formatting
scripts/
  relativize-export.mjs   makes the static export work from any sub-path
```

Charts are hand-built SVG and HTML. Each has a hover tooltip, a **Chart / Table** toggle, a legend with direct labels, and a colorblind-checked floor palette.

## Static hosting

`npm run build:static` writes a self-contained site to `out/`. A post-build step rewrites asset URLs to relative paths, so you can open `out/` from any folder or sub-path (a GitHub Pages project site, a file share, an internal web server) as well as from a domain root.

---

## Known limitations

- **No real backend.** Data lives in one browser's `localStorage`. Two people on two devices don't see each other's actions.
- **No authentication.** The role switcher stands in for sign-in.
- **No real cameras or sensors.** Facility counts, occupancy, and trends are statistical simulations designed to look plausible, not measurements.
- A real deployment would need a server and database for shared state, SIS and roster integration, single sign-on, audit logging, and a formal privacy review before any connection to physical sensors.
