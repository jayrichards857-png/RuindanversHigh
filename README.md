# PassSmart

**Intelligent School Movement Management**: a working prototype of a digital hall-pass and building-movement platform for schools.

PassSmart covers digital passes (request, approve, track, and return), a policy engine, staff check-ins, an audit log, and simulated, privacy-first bathroom analytics. The everyday screens are kept simple: a greeting, big colored tiles, and a few tabs. Deeper admin tools sit one tap away under **More**.

> **Everything in this prototype is fictional and simulated in the browser.** Ridgeline High School, its students, staff, passes, history, closures, and every sensor reading are generated data. There is no backend, no login, no real camera, and no network connection to any device.

---

## Quick start

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Use the role switcher in the top bar (the role menu on phones) to move between **Student**, **Teacher**, and **Administrator**. All three roles share the same live state.

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run build:static` | Portable static site in `out/` that works from any folder or sub-path (see [Static hosting](#static-hosting)) |
| `npm run lint` | ESLint |

Requires Node 20.9 or newer.

---

## The layout

- **Top bar:** PassSmart logo, a *Search students* pill, icon-over-label tabs, the notification bell, and the role switcher.
- **Home** in every role opens with *Good morning, …!*, today's date, and the current period, followed by a board of colored tiles.
  - **Pass tiles** show initials, name, destination, and a live countdown (*4:12 left*). A tile turns red with *over time* when a pass runs past its limit. Tap a tile to open the pass with its staff actions.
  - **Request tiles** show who is waiting and for how long, with **Approve**, **Ask**, and **Deny** right on the tile.
  - Tile colors follow the destination type: blue for bathrooms, pink for the nurse, green for the library, orange for the main office, purple for counseling. All of them keep white text at a contrast of 5:1 or better.
- **More** (the grid icon) lists every other page for the role, the school clock and bell schedule, the 9-step demo guide, and *Reset demo data*.
- **Phones** get a bottom tab bar and a role menu in place of the top tabs.

| Role | Main tabs | Under More |
| --- | --- | --- |
| Student | Home, Request, History, Rules | Settings |
| Teacher | Home, Passes, Check-ins, My Class | Settings |
| Administrator | Home, Passes, Alerts, Bathrooms | Announcements, Building, Facility Intelligence, Analytics, Policies, Audit Log, Settings |

---

## The demo in 9 steps

Open **More → Demo guide**. Its checklist ticks itself off as you go, and each step has a **Go** button.

1. As the **student** (Jordan Rivera), tap a destination tile, pick a reason, and send the request.
2. Switch to **Teacher** (Mr. Okafor). Jordan's request is waiting at the top of Home. Tap **Approve**.
3. Switch back to **Student**. The pass is live, with a running timer.
4. Switch to **Administrator**. Jordan's tile is on the building board. Filter it by destination type, or tap it to open the pass.
5. Open **Bathrooms** to see the three simulated entrance-camera panels, confidence levels, and the correction tools.
6. Open **More → Analytics** for 12 charts, each with a table view and CSV export.
7. Open **More → Policies** and try the simulator.
8. Open **More → Audit Log** to see every action you just took.
9. As the student, tap **I'm back**. The teacher can then confirm the return.

**Reset demo data** (in More, or Settings → Demo controls) restores the starting state. Progress is saved in `localStorage`, so a reload keeps your place.

By default a simulated teacher answers a student's request after 30 seconds if no one switches roles. Change it or turn it off in **Settings → Demo controls**.

---

## Features

### Student
- Colored destination tiles with live availability. Closed destinations turn gray and say so.
- Request a pass with a reason and note. Pending, approved, denied, expired, and cancelled states.
- A live digital pass with a countdown, and **I'm back** to end it.
- **Urgent** access starts a pass immediately and notifies the teacher. Ordinary limits never block it.
- Pass history, the school's rules (limits, building hours), and accommodations shown to the student.

### Teacher
- Home shows requests waiting, students out of class (*2 of 3 allowed out*), returns to confirm, and the class roster.
- Approve, deny with a reason, or ask a question, from the tile.
- **Check-ins** (attention queue) for passes past their limit, with neutral wording only.
- **My Class:** class settings, a per-class limit, and **coverage mode** for a substitute (a reason is required).

### Administrator
- Home shows building counts, a filterable board of everyone out of class, and requests awaiting approval. **Show building details** expands alerts, floors, and trends.
- **Alerts** with escalation levels and acknowledgement.
- **Announcements** to students and/or staff, shown on their Home pages.
- **Building:** floors, destinations, and classrooms. Close a destination or mark it unavailable, with a reason and an optional automatic reopen time. Students see the closure at once.
- **Bathroom Intelligence:** simulated entrance analytics with confidence levels, staff count corrections, and reconciliation.
- **Facility Intelligence:** most- and least-used destinations, average bathroom occupancy, floor congestion, availability, trends against the previous period, and a side-by-side comparison of two destinations.
- **Analytics:** 12 charts, each with a chart or table view and CSV export.
- **Policies:** school → period → grade → individual inheritance, plus a simulator that estimates the effect of a change before publishing it.
- **Audit Log:** append-only record of approvals, denials, overrides, policy and settings changes, closures, corrections, and permission changes, each with who, when, and why.
- **Settings:** General (school info, building hours, bell schedules and weekday assignment), Pass rules, Facilities, Permissions, Privacy, and Demo controls. Saving a significant change asks for a reason and writes it to the audit log.

### Shared
- A simulated school clock and bell schedule (the demo opens in Period 3 at 10:02 AM).
- A notification center, global search (students, staff, destinations, passes), toasts, and a detail panel for any student or pass.
- One shared state for all roles, saved across reloads, with a working reset.

---

## Escalation without accusation

Passes move through neutral statuses: *active*, *approaching limit*, *past limit*, *unresolved*, *awaiting confirmation*, and *on hold*. The interface states it plainly:

> Elapsed pass time does not establish a student's physical location or prove misconduct.

PassSmart never takes disciplinary action on its own and never labels a student. Staff decide what to do, and their decisions are logged.

---

## Privacy design for camera analytics

The bathroom analytics are designed around strict limits. All of them are enforced in the simulation and stated in the interface:

- **Entrance zones only.** Each simulated camera represents a public hallway view of a bathroom *entrance*. No camera is depicted or simulated inside a bathroom. The schematic labels the doorway *Interior not monitored*.
- **No facial recognition and no biometric identification.** Nothing detects, stores, or compares faces, gait, body, or voice.
- **Anonymous aggregate events only.** The only outputs are entry and exit events, plus occupancy estimated as entries minus exits within a capacity cap.
- **Never linked to students.** Camera counts are never matched to passes, schedules, or student records. Pass records and occupancy estimates stay separate, and the Bathrooms page explains why.
- **Confidence, not certainty.** Each estimate carries a confidence level (high, medium, low, insufficient data). Staff can correct a count after a hallway walkthrough, and the correction is logged.
- **Clearly labeled.** Every camera view carries the banner **"SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION."**

Vaping detection is intentionally not part of this prototype.

---

## How the simulation works

- **School clock.** Opening the demo starts a simulated school day at 10:02 AM in Period 3: today on a weekday, or the previous Friday on a weekend. The active bell schedule drives demand.
- **Passes.** A pure reducer (`src/lib/reducer.ts`) handles every action plus a one-second tick (simulated teacher decisions, request expiry, and escalation). Background classes create and end their own passes so the building feels alive.
- **Policy.** `src/lib/policy.ts` resolves the effective rules for a student, period, and destination, and returns what blocks a request and what needs approval.
- **Facility counts.** Arrivals follow a Poisson process scaled by time of day. Visit lengths are log-normal, and occupancy is capped at each facility's capacity. The second floor runs above its normal rate, so the insight about it shows up in most sessions.
- **History.** Analytics and Facility Intelligence use a deterministic generator for the previous 12 weeks. Pass records, facility counts, and closures are generated separately.

---

## Architecture

- **Next.js 16** (App Router, Turbopack), **React 19**, **TypeScript**, **Tailwind CSS 4**, **lucide-react**, plus self-hosted Inter and Plus Jakarta Sans fonts.
- A single page with hash routing (`#dashboard`, `#request-pass`, `#building`, `#audit-log`, …). This keeps the app hostable as plain static files.
- The app renders client-side only, since all state lives in the browser. The demo needs no server or database.

```
src/
  app/          layout, page, global styles and design tokens
  components/   app shell, tile board, overlays, inspector, search, notifications, charts
  views/        student, teacher, admin, alerts, announcements, building, bathrooms,
                facilities, analytics, policies, audit, settings
  state/        demo provider (shared state, clock, simulators), capabilities, hash router
  lib/          types, school data, seed, reducer, policy engine, simulator, facility model,
                analytics, notifications, CSV, formatting
scripts/
  relativize-export.mjs   makes the static export work from any sub-path
```

Charts are hand-built SVG and HTML. Each has a hover tooltip, a **Chart / Table** toggle, and a legend with direct labels.

## Static hosting

`npm run build:static` writes a self-contained site to `out/`. A post-build step rewrites asset URLs to relative paths, so you can open `out/` from any folder or sub-path (a GitHub Pages project site, a file share, an internal web server) as well as from a domain root.

---

## What was tested

These checks were run in headless Chromium against a production build:

- An end-to-end script with 58 checks at desktop width. It covers:
  - request → approve → live pass → return, plus deny with a reason and urgent access;
  - the admin board, filter, and pass panel;
  - camera confidence, correction, and pausing the feed;
  - closing and reopening a destination (and the student seeing it);
  - the policy simulator and inheritance;
  - audit entries, announcements, coverage, check-ins, notifications, and search;
  - settings changes applying everywhere, permissions, and bell schedules;
  - Facility Intelligence, the 12 analytics charts and CSV buttons;
  - persistence across reload and reset.

  All 58 passed with no console errors.
- A phone-width (iPhone 13) script with 12 checks: bottom tabs, the More menu, the role menu, request and approve, and no horizontal scroll. All 12 passed.
- Every role and page at widths of 320, 390, 768, 1280, and 1440 px, with no horizontal overflow and no console errors.
- `tsc --noEmit`, ESLint, and `next build` all pass.

## Known limitations

- **No real backend.** Data lives in one browser's `localStorage`. Two people on two devices don't see each other's actions.
- **No authentication.** The role switcher stands in for sign-in. Permissions in Settings are recorded and audited but don't lock anyone out, since there is no sign-in.
- **No real cameras or sensors.** Counts, occupancy, and trends are statistical simulations designed to look plausible, not measurements. The *Simulate walkthrough count* button reads the simulator's own true count.
- **Retention settings are not enforced.** The Privacy tab records retention periods but deletes nothing.
- **Time zone is a label.** The simulated clock uses the browser's local time.
- **One school.** The district model and school IDs are in place, but only Ridgeline High School is configured, and there is no district-level view.
- **History is fictional.** Past passes, closures, and facility counts before today are generated, not recorded.
- A real deployment would need a server and database for shared state, SIS and roster integration, single sign-on, server-side enforcement of permissions and retention, and a formal privacy review before any connection to physical sensors.
