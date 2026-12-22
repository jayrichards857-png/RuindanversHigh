# Emergency Secure Mode

An administrator turns it on. RealPass then pauses routine passes and shows staff, on one page, what is known about each area of the building.

**It doesn't replace your emergency plan, a call to 911, or your building's alarm.** It makes no decisions, locks no doors, calls nobody, and never says that a place is safe.

## The five answers

| Answer | When |
|---|---|
| **Occupied** | A sensor, a camera or a member of staff noticed someone there |
| **Verified empty** | A named member of staff went there, looked, and found nobody |
| **Unknown** | Nobody is noticed right now, or nothing watches the place. **It may not be empty** |
| **Camera unavailable** | The camera or sensor there doesn't work, so it can't notice anyone |
| **Detection unreliable** | It works, but its numbers can't be trusted right now |

## The rules behind them

1. **Seeing nobody proves nothing.** A camera or sensor can only ever say "occupied". When it sees nobody, the answer is "unknown". No path in the code leads from a device to "verified empty", and tests try to find one.
2. **Only a person can say empty.** They have to be signed in, confirm that they went there and looked, and their name is shown with it. Hall monitors and administrators may; teachers only if the school allows it; students never.
3. **It ends after 10 minutes**, or at once when anything is noticed there, when somebody reports a person, or when a pass to that place starts.
4. **It can't be said while a camera sees someone.** If that is the person checking: step out of view, wait a minute.
5. **A lost connection takes it back.** A screen that hasn't heard from RealPass for a while shows "unknown", not the last good news.
6. **Any member of staff can report that someone is there.** That is always possible, and needs no permission.

When a school starts Secure Mode, ends it, checks an area or reports someone, that goes into the change history with a name and a time. Starting it as a **drill** marks everything as a drill.

## What it can't do

- Tell students, staff and strangers apart.
- See a person who hides, or who is behind a door, a pillar or another person.
- Say anything about a place no device watches. Most rooms are like that.
- Be used by the police or fire service directly. Read the answers to them, *with* the time and the word "unknown" where it says so.
- Work without internet. **Have the paper plan ready.**

## Before you rely on it

- [ ] Practise it as a drill, with everyone who would use it
- [ ] Ask your local police and fire service whether and how they want to hear this
- [ ] Decide who may turn it on when the administrators are away
- [ ] Teach staff the difference between "unknown" and "empty". It is the most important thing on the page

Code: `src/lib/areas.ts` (the rules, with comments), `src/views/secure.tsx` (the page). Tests: `tests/unit/areas.test.mjs`, `tests/e2e/secure.cjs`.
