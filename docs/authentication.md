# Signing in and permissions

Two questions, kept apart in the code: **who are you?** and **may you do this?**

## Who are you

| Way in | How it works | Code |
|---|---|---|
| **Invitation or sign-in link** | An administrator makes a one-time link. The person chooses a password. No one can make an account for themselves | `accounts.ts` |
| **Email and password** | The school code picks the school; it gives no access | `sign-in.ts` |
| **Google** | Only for people who are already at the school ([google.md](google.md)) | `provider-sign-in.ts` |
| **Clever** | Only for people who are already at the school. Clever doesn't check email addresses, so an account in use needs its password once ([clever.md](clever.md)) | `provider-sign-in.ts` |
| **Two-step code** | After any of the above, if it is on: a code from an authenticator app, or a recovery code | `two-step.ts`, `totp.ts` |
| **Doorway counter** | A device key that can only report counts for its own doors | `accounts.ts` |

The demo schools have no passwords. They are fictional, off in production unless you turn them on, and can't lead to a real school.

### Passwords

- Hashed with **scrypt** at the strength OWASP recommends (N=2^15, r=8, p=3), each with its own salt. Older, weaker hashes are replaced at the next sign-in.
- At least 10 characters, with a letter and a number. Well-known passwords, ones that are almost only digits, and ones built from the person's name, the school's name or a common word are refused. No rules about symbols: they lead to "Password1!".
- **Forgotten:** an administrator makes a one-time link (24 hours), or the person asks for one by email (1 hour). A new link cancels the old one. Using it signs out every device and does **not** skip two-step sign-in.
- **The only administrator is locked out:** `npm run account:reset -- --code CODE --email EMAIL`, for whoever runs the server. Lost phone *and* recovery codes: add `--two-step-off`. They then set it up again.

### Two-step sign-in

- **Required for administrators in every new school**, before they see anything. Everyone else can turn it on for themselves; a school can require it of all staff (Settings → Sign-in rules).
- An administrator can lower the rule again. That is written into the change history. Someone who must have it can't turn it off for themselves.
- It needs `REALPASS_SECRET_KEY`. A server without it doesn't ask for codes, because nobody could get in. It starts asking as soon as the key is there.
- What new schools start with: `NEW_SCHOOL_SIGN_IN` in `src/lib/sign-in-rules.ts`.

### Sessions

- The cookie `rp_session` holds a random 256-bit value. The database has only its hash, so a stolen database can't be used to sign in.
- `HttpOnly` (scripts can't read it), `SameSite=Lax`, and in production always `Secure`.
- Ends after **12 hours**, or earlier when nobody uses it: students 2 hours, teachers and hall monitors 4, administrators 1. A school can change that. A screen that refreshes by itself doesn't count as use.
- Ends **at once** when someone signs out, is removed, gets a new password, or is signed out by an administrator. The role is read again on every request, so a change counts immediately.

### Asking again

Before something serious, such as exporting a student's records, making a reset link, turning off two-step sign-in or connecting Google or Clever, HallTempo asks for the person's password again. A forgotten open laptop isn't enough.

### Limits on guessing

Counted in the database, so another address or another server doesn't help. Numbers: `LIMITS` in `src/server/limits.ts`.

| What | Limit |
|---|---|
| Wrong passwords, one account | 8 in 15 minutes |
| Two-step codes, one account | 8 in 15 minutes |
| Wrong passwords, one address | 300 in 15 minutes. High because a whole school can share one |
| Made-up links, one address | 30 in 15 minutes |
| Reset emails, one account | 3 an hour |

A browser that signed in before has its own 8 tries, so a stranger can't lock the owner out on purpose.

## May you do this

Every request is checked on the server, in this order:

1. Is the request from HallTempo's own page?
2. Is there a session? Whose, and at which school?
3. Does the school require two-step sign-in, and has this person set it up?
4. May this **role** do this at all? (`COMMAND_ROLES`, `asAdmin()`)
5. May this **person** do it to this **record**? Students: their own pass. Teachers: their own class.
6. Do the school's own settings allow it?

Hiding a button is only for convenience. The check on the server is what counts.

| | Student | Teacher | Hall monitor | Administrator |
|---|---|---|---|---|
| Ask for a pass, cancel it, check back in | Own | | | |
| Approve, deny, extend, end | | Own class | | All |
| See who is out right now | Only a number | Yes, of other classes without the reason | Yes, without the reason | Yes |
| See past passes | Own | Own class | | All |
| See accommodations and limits | Own | Own class | | All |
| Add extra time or an exemption | | Own class | | All |
| Set daily limits and other accommodations, end them | | | | All |
| Alerts | | Own class | Only their own reports | All |
| Report something to the office | | Chat | Yes | |
| School rules, places, schedule | | Own class limit | | Yes |
| People, sign-ins, devices, Google and Clever | | | | Yes |
| Change history, reports, export, erase | | | | Yes |

A role gets only the data for its screens (`src/server/snapshot.ts`): what someone may not see is never sent, not merely hidden.

There is **no "super administrator"** and no master password. Whoever runs the server can do more through its commands; those are written into the school's history as "HallTempo server command".

## What is written down

Settings → Change history → **People and sign-ins** shows sign-ins, failed and blocked tries, invitations, removals, links, two-step changes, exports and connections: who, when, from which network (never the full address). Nobody can edit it, and neither can the app.

## Maintaining it

- A new permission: change `COMMAND_ROLES`, then the table in `tests/unit/access.test.mjs`. The test fails until both agree.
- A new way to sign in must end in `openSession()` or `afterFirstProof()` in `src/server/sign-in.ts`. That keeps two-step sign-in, the history and the cookie rules the same for all.
- Test it: `npm run test:unit` and `npm run test:e2e -- accounts security google clever`.
