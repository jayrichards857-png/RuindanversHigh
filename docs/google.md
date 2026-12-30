# Google Workspace

**Status: built and tested against a stand-in for Google (`tests/fake-google.mjs`). Not yet tried with the real Google**, because that takes credentials only you can get. Until a server has them, Settings says "Not set up on this server" and everyone uses a password.

## What it does

| | What HallTempo asks Google for | Who can turn it on |
|---|---|---|
| **Sign in with Google** | Name, email and a lasting account id | A HallTempo administrator with any Google account from the school |
| **People from Google** | The above, plus a read-only list of the organization's users (`admin.directory.user.readonly`) | A HallTempo administrator with a Google Workspace *administrator* account |

HallTempo can't change anything at Google, and doesn't ask for mail, files, calendars, classes or contacts.

## Setting it up (once per server, about 20 minutes)

1. Go to [console.cloud.google.com](https://console.cloud.google.com), sign in with an account your company controls, and create a project.
2. **APIs and services → Library**: turn on **Admin SDK API**. Sign-in alone doesn't need it.
3. **OAuth consent screen** (Google also calls it "Google Auth Platform"): app name, support email, your domain and privacy policy. Under data access, add the scopes `openid`, `email`, `profile` and `https://www.googleapis.com/auth/admin.directory.user.readonly`.
4. **Audience**: *Internal* works for one school's own Google Workspace and needs no review by Google. *External* is needed to serve several. See "Before real schools" below.
5. **Clients → Create client → Web application**. Authorized redirect URI, exactly:

   ```
   https://YOUR-DOMAIN/api/auth/google/callback
   ```

   For a test on your own computer: `http://localhost:3000/api/auth/google/callback`.
6. Put the client ID and secret in the server's settings as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. They are secrets: never in the code. `REALPASS_SECRET_KEY` and `REALPASS_PUBLIC_URL` must be set too. Restart.

In HallTempo, a school's administrator then opens **Settings → Google and Clever**.

## First test with the real Google

Do this with a test Google Workspace and made-up people, before any real school. Tick off each line; nothing here has been confirmed yet.

- [ ] Connect sign-in only. Google's page shows your app's name and only name, email and profile.
- [ ] Sign in as a person with a HallTempo password: it asks for that password once, then never again.
- [ ] Sign in with a personal Gmail account: refused.
- [ ] Connect with people, using an administrator account. The folders and numbers match the Admin console.
- [ ] Bring in a few people, then sign in as one of them. **This checks an assumption: that the id in Google's user list is the same as the id at sign-in.** If it isn't, they see "Nobody at this school has the email…" or "linked to a different account". Then `subject` in `asRoster()` (`src/server/google.ts`) must change.
- [ ] Suspend someone in the Admin console, press **Check for changes**: they are listed under "Will be removed".
- [ ] Disconnect. HallTempo disappears from the account's third-party connections at Google.

## Before real schools

- **Google's review.** The user-list permission is a "sensitive" one. An external app needs Google's verification before more than 100 people can use it. While the app's status is "Testing", permission to read the list also ends after 7 days. A Workspace administrator who marks the app as *Trusted* avoids both for their own organization.
- **Students under 18.** In Google Workspace for Education, students marked as under 18 can't use an outside app until their administrator allows it (**Admin console → Security → API controls → App access control**). Every school has to do this.
- **Parental consent** for outside services used by under-18s is the school's responsibility under Google's terms. Put this in your agreement with the school.

Google changes these rules. Read its current pages: [app access control](https://support.google.com/a/answer/7281227), [under-18 access](https://support.google.com/a/answer/13288950), [unverified apps](https://support.google.com/cloud/answer/15549945).

## How it works

**Signing in** (`src/server/oidc.ts`, `provider-sign-in.ts`)

1. The person types their school code and presses **Sign in with Google**. The school always comes from here, never from Google.
2. The server makes one-time secrets, locks them in an encrypted cookie in that browser, and sends the browser to Google.
3. Google sends it back with a one-time code. The server checks that this browser started it, swaps the code for a signed statement, and checks the signature, who issued it, who it is for, its age and its one-time number.
4. HallTempo looks for that Google account's **lasting id**. An address can be given to someone else later, so email is only used the very first time:

| The first time | What happens |
|---|---|
| Nobody at the school has that email | Not let in. No account is made |
| Personal account, or from another organization | Not let in |
| Has a HallTempo password | They type it once, then the two are linked |
| Has an invitation, but hasn't joined | Told to open the invitation first |
| Has no password (added from Google or a file) | Linked right away: the school added that address, and the organization vouches for it |

**Bringing people in** (`src/server/connections.ts`, `google.ts`, `roster.ts`)

- Google has no grades or homerooms. The administrator says what each folder (organizational unit) is. Names like "Grade 9" get a suggestion.
- Nothing changes until the administrator has seen exactly who will be added, changed and removed. If the list is different by the time they press the button, nothing happens.
- Administrators are never added, changed or removed this way.
- Only people who came from Google can be removed by it. Someone an administrator removed by hand is not brought back.
- If more than 5 people *and* more than 10% would leave at once, the nightly update stops and asks a person.
- If Google fails halfway through the list, nothing is changed. Half a list would look like half the school left.

**The key to the list** is stored encrypted with `REALPASS_SECRET_KEY` and tied to its school, so a copy of the database alone can't use it. Disconnecting takes it back at Google, deletes it here and signs out everyone who came in through Google.

## Maintaining it

| To change | Look in |
|---|---|
| The sentences people see when something goes wrong | `src/lib/providers.ts` |
| Guesses from folder names | `suggestChoice()` in the same file |
| What Google is asked | `src/server/google.ts` |
| When an update stops because many would leave | `tooManyLeaving()` in `src/server/roster.ts` |

Test it: `node --import ./tests/unit/register.mjs --test tests/unit/google.test.mjs` and `npm run test:e2e -- google`. Both start their own stand-in. `REALPASS_TEST_GOOGLE` points HallTempo at it, and is ignored unless both the stand-in and HallTempo itself are at `localhost`.
