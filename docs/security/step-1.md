# Security, step 1: closing the confirmed vulnerabilities

> **Later change:** the database is now PostgreSQL and every account belongs to one school. This report describes the app as it was at the end of Step 1.

**Status: fixed and tested on test data. HallTempo is not production-ready.** These tests were written by the same people who wrote the fixes. They show that the specific problems below are gone. They do not show that no others exist, and they are not an independent penetration test.

"Before" is commit `4eb737e`. "After" is the commit that added this page. Every number was measured by running the same test on both.

## Summary

| # | Problem | Severity | Before | After | Commit |
| --- | --- | --- | --- | --- | --- |
| H1 | Sign-in limit could be bypassed | High | 40 of 40 guesses checked | 8 of 40 checked | `8473bd6`, `ab1b752` |
| H1b | An invitation could be used to guess an existing password (found during this work) | High | 30 of 30 checked | 8 of 30 checked | `8473bd6` |
| H3 | Change history could be invented, skipped or edited | High | A made-up entry was stored | Refused, and every change is recorded | `bae5032` |
| H4 | No record of sign-ins, invitations, removals or device keys | High | Nothing recorded | Recorded, administrators only | `4be9e0d` |
| H6 | Two servers overwrote each other's changes | High | 43 of 100 changes kept | 100 of 100 kept | `0393b65`, `6f86962` |
| H6b | A person removed in the middle of a request could still finish it (found during this work) | Medium | Change accepted | Change refused | `0393b65` |
| M1 | A class could not join from one school network | Medium | 8 of 60 students joined | 60 of 60 joined | `8473bd6` |
| M2 | No security headers | Medium | Injected script ran | Injected script blocked | `fcb4477` |
| M4 | The sign-in cookie was not always HTTPS-only | Medium | Depended on a proxy header | Always, in production | `fcb4477` |
| L1 | An invitation revealed whether the email had an account elsewhere | Low | Revealed | Not revealed | `6607076` |
| L2 | Settings accepted unknown fields | Low | Stored | Refused | `6607076` |
| L3 | A damaged cookie caused a server error | Low | Error 500 | Treated as signed out | `6607076` |
| L5 | Health page and headers described the technology | Low | Versions and counts shown | Only `{"ok":true}` | `fcb4477` |
| L7 | Demo schools were on by default in production | Low | On | Off unless switched on | `6607076` |

## H1. The sign-in limit could be bypassed

**What it was.** After 8 wrong passwords the server should refuse more. By changing one line of the request, a program could keep guessing forever.

**Root cause.** Guesses were counted per network address, and the address came from the `X-Forwarded-For` header. Whoever sends a request can write anything there. The count was also kept in one server's memory, so a second server or a restart began again at zero.

**The fix.** `src/server/limits.ts`

- Guesses are counted **per account**, in the database. A new address or another server makes no difference.
- The guess is counted **before** the password is checked, so many guesses at the same moment can't slip through.
- A browser that has signed in to the account before gets its own 8 tries. A stranger guessing therefore can't keep the owner out of their own computer.
- One address may make 300 wrong guesses across all accounts in 15 minutes. That is high on purpose: a whole school often shares one address.
- An email with no account gets the same limit and the same messages, so the answers don't reveal who has an account.
- The same limit covers passwords typed into an invitation (H1b).

**How to maintain it.** The numbers are in `LIMITS` at the top of the file. Set `REALPASS_TRUSTED_PROXIES` to the number of proxies in front of the app. If it is wrong, the per-address limits are weaker, but the per-account limit still holds.

**How to test it.** `npm run test:unit` ("password guessing"), and `tests/e2e/security.cjs` against two running servers.

## M1. A class could not join from one school network

**Root cause.** Every attempt to accept an invitation counted, including successful ones, and everyone at school shares an address. The ninth student was refused.

**The fix.** A real invitation is a long random link that works once, so using one is never limited. What is limited is what an attacker would do: trying **made-up** links (30 per address in 15 minutes) and guessing passwords. A password that is too weak no longer uses up a try.

**How to test it.** "a school joining together" in the unit tests: 60 students join from one address while made-up links from that address are refused.

## H3. The change history could be invented, skipped or edited

**Root cause.** The browser sent the history text along with the change, and the server stored it as it was. A teacher could store a sentence about a pass that never existed, or change a setting and send no sentence at all. Nothing stopped the stored rows from being edited later.

**The fix.**

- The browser sends only the new settings and an optional reason. The server compares old and new and writes the entries itself: `describeSettingsChange()` in `src/lib/settings-history.ts`. The confirmation dialog uses the same function, so what someone confirms is exactly what gets recorded.
- The name, role and account ID come from the signed-in session. The account ID matters because people choose their own display name. Only administrators see it.
- Database triggers (`003_protect_change_history`) refuse to edit or replace an entry, or to delete one early. Demo schools are exempt from the delete rule so that "Reset demo" works.
- Two cases that were never recorded now are: rules changed in the same save as a closure, and a new reason for a place that is already closed.

**How to maintain it.** A new setting is recorded automatically as `Setting: <name>`. Add a description in `settings-history.ts` to make it read better. A unit test changes every setting and fails if one leaves no entry.

**How to test it.** "change history" in the unit tests.

## H4. No record of who can get in, or who tried

**Root cause.** Only pass and settings changes were recorded. Inviting or removing people, device keys and sign-ins left no trace.

**The fix.** `src/server/access-log.ts` and the `access_events` table. Administrators of real schools see it under **Advanced → Change history → People and sign-ins**. It records sign-ins, wrong passwords, blocked sign-ins, sign-outs, invitations sent, used or cancelled, people joining or being removed, and device keys. It is protected by the same kind of triggers.

**Privacy.** Only the network is kept (`192.0.2.x`), never a full address. If someone types an email that has no account, what they typed is not stored: people sometimes type a password into the wrong box. Entries are deleted after the school's own history retention period.

**How to test it.** "people, device and sign-in records" in the unit tests.

## H6. Two servers overwrote each other

**Root cause.** Each request read the school, changed it in memory and wrote it back, but only the writing was protected. If two servers read the same version, the second one to write erased the first one's change, and both people were told "saved".

**The fix.** `src/server/db.ts` and `src/server/repo.ts`

- Reading, changing and saving are now one database transaction that takes the write lock **before** reading. The next server waits its turn and then reads the newest version.
- As a second safeguard, each save checks that the version it started from is still current. If not, it is refused (409) instead of overwriting.
- If the database stays busy for more than 5 seconds the person is asked to try again (503). Nothing is half saved.
- The session is checked again inside the transaction, which fixes H6b.
- Several servers can now open a brand-new database at the same moment. Before, this failed in 12 of 12 rounds; after, in 0 of 30.

**What this does not solve.** The servers must share one disk, because SQLite is a file. Only one change is saved at a time, which limits how large a school one database can serve. Servers on separate machines need a different database (PostgreSQL is planned). Do not put the SQLite file on a network drive.

**How to test it.** `tests/unit/concurrency.test.mjs` starts 4 separate server processes. `tests/e2e/security.cjs` sends 60 changes at once through two running servers.

## M2, M4, L5. Headers, HTTPS-only cookies and technology disclosure

**Root cause.** The framework's defaults were never changed.

**The fix.** `src/server/security-headers.ts` holds all of it, with a comment for each line.

| Header | What it does |
| --- | --- |
| Content-Security-Policy | The browser runs only scripts that belong to HallTempo. Each page carries a new random code (a nonce), and a script without it doesn't run |
| Strict-Transport-Security | After the first visit, browsers use only HTTPS for a year |
| X-Frame-Options, `frame-ancestors` | No other site can show HallTempo inside a frame and trick people into clicking |
| X-Content-Type-Options: nosniff | A file is never treated as a script because of what it looks like |
| Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy | Other sites don't learn which page someone came from; HallTempo can't use the device's camera, microphone or location; other windows can't reach in |

`X-Powered-By` is gone, and the health check says only `{"ok":true}`. In production the sign-in cookie is always marked HTTPS-only, except on `localhost`.

**How it works.** `next.config.ts` sends the fixed headers with everything. `src/proxy.api.ts` adds the page policy, because its random code must be new each time. That is why pages are now built per request instead of once.

**How to maintain it.** If a page ever needs something from another site, such as a font or a video, the browser console will say what was blocked. Allow that one address in `pageCsp()`. Never add `'unsafe-inline'` to `script-src`.

**Limits.** Style *attributes* are still allowed, because chart bars use them. File paths such as `/_next/` still show which framework is used; hiding that would not make anything safer. HSTS does not cover other sites on the same domain; that is the school's decision. The offline preview has no server and so sends no headers.

**How to test it.** `tests/e2e/security.cjs` injects a script, an event handler, a `javascript:` link and a style into the running site, tries to send data elsewhere, and tries to frame it.

## L1, L2, L3, L7. Smaller fixes

- **L1.** Opening an invitation said whether that email already had a HallTempo account at another school. It no longer does. The person says so themselves with a button.
- **L2.** Settings accepted fields HallTempo doesn't know, and rules for places or teachers that don't exist. `validate-settings.ts` now refuses them.
- **L3.** A damaged cookie made the server answer with an error. It now means "signed out".
- **L7.** Demo schools can be opened by anyone, so in production they are off unless `REALPASS_DEMO_SCHOOLS=on`. Switching them off also ends demo sessions that are still open.

## Test results

| Test | Before (`4eb737e`) | After |
| --- | --- | --- |
| Existing unit tests | 53/53 | 53/53 |
| New security unit tests | 6/33 | 33/33 |
| New multi-server tests | 1/7 | 7/7 |
| New live test, two production servers | 5/26 ¹ | 34/34 |
| Schools, in a browser | 73/73 | 73/73 |
| Demo, in a browser (server / offline preview) | 57/57, 57/57 | 61/61, 61/61 ² |
| Website, in a browser (server / offline preview) | 74/74, 74/74 | 75/75, 75/75 ² |
| Phones, in a browser (server / offline preview) | 21/21, 21/21 | 21/21, 21/21 |
| `npm audit` | 0 known problems | 0 known problems |

¹ On the old code some checks could not run because the step before them failed, so fewer were counted. Some of the new unit tests also fail there simply because the feature, such as the sign-in record, did not exist.
² Five checks were added with the bathrooms separated by gender (a later request, not part of this step).

**Measured on two live servers**

| | Before | After |
| --- | --- | --- |
| 40 password guesses from 40 made-up addresses | 40 checked | 8 checked |
| 60 changes sent at once | 48 kept, all 60 reported as saved | 60 kept |
| 45 invited students joining at once from one address | Some refused | All joined |
| Script, event handler and link injected into a page | All ran | None ran |
| Shown inside another site's frame | Yes | No |

The number of changes lost before the fix varied from run to run.

**Separation between schools** was tested again and still holds, as it did before: an administrator of one school can't reach another school's records, a school ID in a request is ignored, and requests for two schools at the same moment never mix.

**Upgrading an existing database.** A database made by the old version was opened by the new one. Every row count stayed the same, an old account could sign in, old settings could be changed, and old history became protected. The upgrade runs by itself when the server starts. Back up the file first: the old version was not tested on an upgraded database.

One older test failed at some times of day, in the old version too, because school rules depend on the clock. It now sets those rules itself and passed at 31 different times, including weekends.

## Still open after this step

These are known and planned. None were made worse here.

- There is no password change or reset, and email addresses are not verified.
- The sign-in limit slows guessing down; it can't stop someone patient with a weak password to guess. There is no check against leaked passwords and no two-step sign-in.
- Eight wrong guesses keep an account from signing in on a **new** browser for up to 15 minutes. Browsers used before are not affected.
- Sessions have no idle timeout, and there is no "sign out everywhere".
- Anyone with direct access to the server's database file can remove the triggers and change history. Protecting against that needs copies kept somewhere else.
- An administrator can shorten how long history is kept (one year at least). The change is recorded, and older entries are then deleted.
- There are no automatic backups, and the database file is not encrypted by HallTempo.
- One SQLite file limits capacity and keeps all servers on one machine.
- There has been no independent security review.
