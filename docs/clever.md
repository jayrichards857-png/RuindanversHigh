# Clever

**Status: built and tested against a stand-in for Clever (`tests/fake-clever.mjs`), written from Clever's public documentation in December 2026. Not yet tried with the real Clever**, because that takes an agreement and credentials only you can get. Until a server has them, Settings says "Not set up on this server".

## What it does

| | |
|---|---|
| **Log in with Clever** | People press the button on HallTempo's sign-in page, or HallTempo on Clever's own page |
| **People from Clever** | Teachers, students, grades and homerooms of one school, by hand or every night |

HallTempo can't change anything in Clever.

**To see the page before you have any of this:** open a demo school as an administrator, then **Settings → Clever**. It is the same page with made-up people, and it says so. Real schools get the real page, under **Settings → Google and Clever**.

**What it reads:** a lasting account id, name, email, school, role, grade, a teacher's title, and which classes are homerooms or have a subject. Clever offers more: birthdays, addresses, race, language, support plans. HallTempo drops all of that before anything is saved (`asRoster()` in `src/server/clever.ts`; a test looks through the whole database for it). It also stays on version 3.0 of Clever's data on purpose: 3.1 adds disability information. Still, ask districts to share only what is listed here.

## Getting access (weeks, not minutes)

1. **An agreement.** Clever no longer offers sign-in alone. You need "Clever Complete" (sign-in plus lists of people). Start at [clever.com/developer-signup](https://www.clever.com/developer-signup). It is a paid subscription, so ask for the price first.
2. **A developer account with a sandbox**, a made-up district to test with. Clever gives you a client ID and a client secret.
3. In Clever's dashboard, under **Settings**, make this the **first** redirect address. People who start on Clever's own page always arrive at the first one:

   ```
   https://YOUR-DOMAIN/api/auth/clever/callback
   ```

   For a test on your own computer: `http://localhost:3000/api/auth/clever/callback`.
4. Put the two values in the server's settings as `CLEVER_CLIENT_ID` and `CLEVER_CLIENT_SECRET`. The secret opens the lists of every district that uses your app, so it never goes in the code, a chat or an email. `REALPASS_SECRET_KEY` and `REALPASS_PUBLIC_URL` must be set too. Restart.
5. Do the first test below in the sandbox.
6. **Certification.** Clever checks your app before real districts can use it. Its documentation says one to two weeks.

Then, for each school: the district adds HallTempo in Clever and shares that school. A HallTempo administrator opens **Settings → Google and Clever → Connect Clever**.

## First test with the real Clever

Use the sandbox and its made-up people. Nothing here has been confirmed yet. The first three check things that Clever's public pages don't spell out, so expect that one of them may need a small change in `src/server/clever.ts`.

- [ ] Connect, then press **See who would be brought in**. This uses the district's key. **The exact form of Clever's answer isn't in its public documentation.** HallTempo expects `{"data": [{"owner": {"type": "district", "id": "…"}, "access_token": "…"}]}`. If it is different, you see "Clever doesn't share your school's list" and `districtToken()` has to change.
- [ ] Connect as a sandbox *staff* person and as a *district administrator*. The first only sees their own school, the second sees all. A teacher or student is refused.
- [ ] The numbers of teachers and students match Clever's dashboard. (HallTempo asks for one role at a time per school. Clever documents that for a whole district.)
- [ ] Log in as a student who was brought in: no password needed.
- [ ] Log in as somebody who already had a HallTempo password: asked once, then never again.
- [ ] Open HallTempo from Clever's own page, also with somebody else still signed in to HallTempo in that browser. You are the new person.
- [ ] Homerooms are right. HallTempo uses classes with the subject "homeroom/advisory".
- [ ] Stop sharing the school in Clever and press **Check for changes**: an explanation, and nobody is removed.
- [ ] If Clever turned OpenID Connect on for your app: logging in still works. HallTempo then also checks Clever's signed statement and expects its one-time number back.

## How it works

**Logging in** (`src/server/provider-sign-in.ts`) is the same as with [Google](google.md#how-it-works), with three differences:

1. **Clever doesn't check email addresses.** So an email alone never opens an account:

| Who comes | What happens |
|---|---|
| Brought in from the school's Clever list, account never used before | In, no password |
| On the list, but the HallTempo account was already in use, or is an administrator's | Types their HallTempo password once |
| Not on the list, same email as an account with a password | Types that password once |
| Not on the list, and that account has no password | Not let in. Asks the office |
| Unknown | Not let in. No account is made |

   Until somebody has typed that password, a new email in Clever doesn't change their email in HallTempo either. Otherwise a password reset could go to the wrong person.

2. **People can start on Clever's page.** That request carries nothing that proves where it came from, so HallTempo uses nothing in it. It starts a login of its own, and Clever answers without asking again. The school is then found by the account's lasting id, or else by the Clever school it belongs to.
3. **Clever doesn't offer PKCE**, a protection that makes a stolen login code useless. The code only works once, for one minute, and together with the client secret.

**Which school's list** (`src/server/clever-connection.ts`). Clever gives an app one key per *district*. Nothing on Clever's side stops an app from mixing up schools, so HallTempo does:

- Whoever connects must be staff at that school in Clever, or run the district. This is checked again on the server for every choice of school.
- Every record from Clever must name the right district. One that doesn't stops the update.
- The district's key is asked for each time and never saved. A copy of the database holds nothing that opens Clever.

**Updates** follow the same rules as Google's: you see everything first, administrators are never touched, half a list changes nothing, and the nightly update stops when many people would leave. Clever's own errors are retried after 1, 2 and 4 seconds. Only one of Google and Clever can update the list at night, or they would undo each other. Logging in with both is fine.

**Disconnecting** forgets the connection here and signs out everyone who came in through Clever. To stop the sharing itself, a district administrator turns HallTempo off in Clever.

## Good to know

- **Not added:** school staff who don't teach, parents, and grades outside 9 to 12. Add hall monitors and administrators by hand.
- **The connection stays when the person who made it leaves.** Another administrator can press **Connect again** at any time.
- **Impersonation.** Clever lets some district administrators log in to apps *as* another person, to help them. HallTempo can't tell the difference: its sign-in record shows the person, not the administrator. Clever's support can mark such logins (`loginas_by_admin`). Ask for that before a real school, and have HallTempo record it.
- **One Clever login for everything** means that a stolen Clever account also opens HallTempo. Two-step sign-in in HallTempo still applies on top.

## Maintaining it

| To change | Look in |
|---|---|
| The sentences people see when something goes wrong | `src/lib/providers.ts` |
| What Clever is asked, and what is kept | `src/server/clever.ts` |
| Who may connect which school | `src/server/clever-connection.ts` |
| Who may log in without a password first | `trusted()` in `src/server/roster.ts` |

Test it: `node --import ./tests/unit/register.mjs --test tests/unit/clever.test.mjs` and `npm run test:e2e -- clever`. Both start their own stand-in. `REALPASS_TEST_CLEVER` points HallTempo at it, and is ignored unless both are at `localhost`.

Clever's own pages: [logging in](https://dev.clever.com/docs/oauth-implementation), [security](https://dev.clever.com/docs/il-security), [special cases](https://dev.clever.com/docs/best-practices-edge-cases), [lists and limits](https://dev.clever.com/docs/paging-and-limits), [people](https://dev.clever.com/docs/users), [classes](https://dev.clever.com/docs/sections), [certification](https://dev.clever.com/docs/district-sso-certification-guide).
