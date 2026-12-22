# Security audit report

What was found from the first audit until today, how serious it was, what was done, and how that was checked. December 2026.

**In one paragraph:** the first audit found 7 high, 11 medium and 8 low problems. All 7 high ones are fixed and tested. Of the medium ones, 10 are fixed and 1 is a decision for you (the repository is public). All 8 low ones are fixed. The work itself turned up 8 more, also fixed. What is still open is in [remaining-risks.md](remaining-risks.md), and it is enough to say: **not ready for real students yet.**

## How to read this

- **High:** fix before any real student data. **Medium:** before or during a pilot. **Low:** when convenient.
- **Tested** means an automated test tries the attack and fails if it works again. **Checked** means tried by hand or read, once.
- The audit, the fixes and the tests come from the same author. **Nobody independent has looked at them.** Tests show that these attacks fail; they can't show that no other works.

## First audit: high

| # | Problem | What could happen | What was done | Status |
|---|---|---|---|---|
| H1 | The limit on password guesses could be bypassed | Guessing any account's password without end | Guesses are counted per account, in the database, before the password is checked | Fixed. Tested, also with 4 servers |
| H2 | No way to change or reset a password | Locked out for good; a school's only administrator too | Password change, one-time reset links by an administrator or email, a server command for the last administrator | Fixed. Tested |
| H3 | Change history could be invented or skipped | Not usable in a dispute | The server writes it from what really changed. The database refuses edits | Fixed. Tested |
| H4 | Sign-ins, invitations, removals and keys left no trace | A taken-over account goes unnoticed | A second history, for administrators | Fixed. Tested |
| H5 | No backups | One broken disk loses every school | Encrypted backups every 24 hours, each restored and compared | Fixed. Tested. **Copying them elsewhere is yours to set up** |
| H6 | Two servers overwrote each other's changes | Lost passes and settings | One change at a time per school | Fixed. Tested: 100 of 100 changes kept |
| H7 | One school's names in shared memory | With a new database, names could reach another school | PostgreSQL with row-level security; the shared moment can't be interrupted | Fixed. Tested with 120 overlapping requests |

## First audit: medium

| # | Problem | What could happen | What was done | Status |
|---|---|---|---|---|
| M1 | Only 8 people per network could join in 15 minutes | A class can't start | Only made-up links count | Fixed. Tested with 60 |
| M2 | No security headers | Easier to trick people or run foreign scripts | Strict page policy, HSTS, no framing | Fixed. Tested in a browser |
| M3 | Sessions lived 12 hours whatever happened | A shared computer stays signed in | Idle limits per role, a list of devices, sign out everywhere | Fixed. Tested |
| M4 | HTTPS wasn't enforced for the cookie | It could be read on the way | Always HTTPS-only in production | Fixed. Tested, also behind a real HTTPS proxy |
| M5 | No two-step sign-in | One stolen password opens a school | Authenticator app and recovery codes; required of administrators in new schools | Fixed. Tested. **Teachers choose for themselves unless the school requires it** |
| M6 | Some data was never deleted; no export or erase | Breaks retention duties | Hourly clean-up of every table; export and erase one student; export and delete a school | Fixed. Tested |
| M7 | A few hundred open screens were the limit | Slow or down at a big school | A refresh without news costs almost nothing | Fixed. Measured: 2,500 people on one server |
| M8 | Teachers received other classes' past passes | More student data than needed | Other classes: only who is out now, without the reason | Fixed. Tested |
| M9 | No hall monitor role | Shared teacher sign-ins | Own role with its own narrow view | Fixed. Tested |
| M10 | Nobody would notice problems | Failures and old packages stay | Checks on every push, error reports, uptime check, Dependabot | Fixed. Runs on GitHub. **Error and uptime alerts need your addresses** |
| M11 | The repository is public | Attackers can read the code | Nothing secret is in it or its history (scanned) | **Open: your decision** |

## First audit: low

| # | Problem | What was done | Status |
|---|---|---|---|
| L1 | An invitation showed whether an email has an account elsewhere | Not shown any more; accounts belong to one school | Fixed. Tested |
| L2 | Settings accepted unknown fields | Refused | Fixed. Tested |
| L3 | A damaged cookie caused a server error | Treated as signed out | Fixed. Tested |
| L4 | Weaker password hashing than recommended | OWASP's strength, off the main thread; old ones replaced at sign-in | Fixed. Tested |
| L5 | The health page showed versions | Only "ok" | Fixed. Tested |
| L6 | Students received settings and details they didn't need | Only what their screen shows | Fixed. Tested |
| L7 | Demo schools were on by default | Off in production unless turned on | Fixed. Tested |
| L8 | A changed name might not show | A counter instead of a guess | Fixed. Tested |

## Found while working

| # | Problem | Severity | What was done | Status |
|---|---|---|---|---|
| N1 | An invitation could be used to guess an existing password | High | The same limit applies | Fixed. Tested |
| N2 | A person removed in the middle of a request could finish it | Medium | Checked again when saving | Fixed. Tested |
| N3 | Reports of real schools showed made-up demo numbers | Medium: wrong decisions about real students | Only the school's own passes; "no passes yet" when there are none | Fixed. Tested |
| N4 | A name starting with `=` could become a formula when a report is opened in Excel | Medium | Such text is defused in every export | Fixed. Tested |
| N5 | Demo buttons were shown on servers without demo schools, and did nothing | Low | Hidden there | Fixed. Tested |
| N6 | The page didn't say when it had lost the connection | Low: someone may trust old information | A clear notice | Fixed. Tested |
| N7 | A test failed now and then, depending on the clock | Low: people learn to ignore red | The test was wrong, not the code. Corrected | Fixed |
| N8 | Someone whose school requires two-step sign-in could still turn it off with a hand-made request | Low: needs their password and an open session, and nothing opened until it was on again | The server refuses it too | Fixed. Tested |

Details of the first group: [step-1.md](step-1.md).

## What the test suite covers

| Asked for | Where | |
|---|---|---|
| Sign-in failures | `signin`, `account`, `backend`, `google`, `clever`; browser: `accounts` | ✓ |
| Unauthorized API access | `access`: all 45 addresses without a session, and with a made-up one | ✓ |
| Privilege escalation | `access`: every administrator address and all 30 commands as every role; `roles` | ✓ |
| Cross-school access | `isolation`, `access`, `security`; browser: `schools` | ✓ |
| Sessions | `account`, `security`, `google`, `clever` | ✓ |
| Password reset | `account`; browser: `accounts` | ✓ |
| Input validation | `access`: nonsense to every address; `backend`, `security` | ✓ |
| Rate limits | `signin`, `concurrency`, `account`; browser: `security` | ✓ |
| CSRF | `access`: every address that changes something, three ways | ✓ |
| XSS | browser: `security`. Scripts typed into names, notes, chat, announcements, accommodations and reports, opened on the screens of all four roles; and a script put into the page itself, which the page policy stops | ✓ |
| SQL injection | `access`: 8 attacks in every text field of every address and command; the code is searched for unsafe queries | ✓ |
| Vulnerable packages | `npm audit` on every push and weekly: 0 known today | ✓ |
| Restoring backups | `operations`: back up, encrypt, restore, compare; damaged and wrong-key files are refused | ✓ |

**Not covered by any test:** a public domain with its own certificate, a managed database, a large flood of requests, the real Google and Clever, a stolen server, tricking people, and whatever nobody thought of.
