# Remaining vulnerabilities and risks

What is still open, sorted by how serious it is. "Yours" means nobody but the owner of HallTempo can do it.

## High: before any real student data

| # | Risk | What could happen | What to do | Who |
|---|---|---|---|---|
| R1 | **Nobody independent has tested it** | A hole we didn't think of, found by someone else first | A penetration test by a specialist, of sign-in, permissions and the separation of schools. Then fix and test again | Yours |
| R2 | **No legal and privacy review** | Breaking FERPA, COPPA or a state's student-privacy law; no contract with schools | A lawyer who knows education privacy: privacy policy, terms, data agreement for schools, how long to keep things | Yours |
| R3 | **It has never run on a real server** | A wrong setting only shows up there | Deploy with made-up people first, and go through [production-readiness.md](../production-readiness.md) | Yours, with [deployment.md](../deployment.md) |
| R4 | **Backups stay on the same machine** unless you copy them | One accident takes the data and its backups | Copy them to storage at another company every day; keep the keys apart | Yours |
| R5 | **No plan for a leak** | Losing days in the worst moment; missing legal deadlines | One page: who decides, who tells the schools, by when, who helps | Yours |

## Medium: before or during a pilot

| # | Risk | What could happen | What to do |
|---|---|---|---|
| R6 | Two-step sign-in is required of administrators only, and they can turn that rule off | A teacher's stolen password opens one class; a school without the rule is open to a stolen administrator password | Consider requiring it of all staff. Look at the rule when you visit a school; turning it off is in the change history |
| R7 | Google and Clever were only tested against stand-ins | The real ones do something differently | The checklists in [google.md](../google.md) and [clever.md](../clever.md), with test accounts. Google's review for more than 100 people; Clever's certification |
| R8 | Error and uptime alerts go nowhere until you set them | A broken night goes unnoticed | `REALPASS_ERROR_WEBHOOK`, `UPTIME_URL`, and a separate uptime service |
| R9 | Looking at records isn't written down, only changing them | You can't tell who read a student's passes | Decide with your first school whether they need it. It is a lot of extra data about staff |
| R10 | No warning about unusual sign-ins | A stolen account is noticed late | Someone at the school looks at "People and sign-ins" weekly. Later: an email about a new device |
| R11 | Passwords aren't compared with known leaks | People reuse leaked passwords | Two-step sign-in, or Google or Clever. Later: a check against a downloaded list, so that no password leaves the server |
| R12 | A flood of requests | HallTempo is down for a while | A hosting service or a service in front with flood protection. **Schools keep paper passes ready** |
| R13 | An erased student is still in older backups and named in the history | A family asks for everything to be gone | Backups end after 35 days, history after the school's retention time. Put this in the privacy policy |
| R14 | The repository is public | Others study the code for weak points | Make it private in GitHub's settings. Nothing secret is in it either way |

## Low

| # | Risk | What to do |
|---|---|---|
| R15 | The page policy allows inline styles, because React needs them. Scripts are strict | Watch for a better way in Next.js |
| R16 | Whoever has a sign-in link that was forwarded gets in first | Links work once and end after 14 days. Give them out personally, or use Google or Clever |
| R17 | Changes at one school happen one after another | Fine up to thousands of people. Measure again before a school with more than 5,000 |
| R18 | One region, one database. If it fails, everyone waits | A managed database with a standby |
| R19 | The building is fixed: 3 floors, 7 bathrooms, grades 9 to 12 | Other schools don't fit yet. This is a missing feature, not a hole |
| R20 | Chat between staff isn't filtered and can hold anything | Tell staff that it is a school record |

## What can't be solved with code

- An administrator can read everything at their school.
- Whoever has the server or the database owner's password can read every school.
- An open, unlocked laptop.
- A pass says that someone may be out. It never proves where they are.
