# Threat model

Who might attack RealPass, what they would want, what stops them, and what doesn't. Read it again whenever something big changes: a new way to sign in, a new outside service, a new kind of data.

This is our own analysis. It doesn't replace an independent penetration test.

## What is worth protecting

| What | Why it matters |
|---|---|
| **Accommodations and limits** for single students | Can reveal health or family matters. The most sensitive data here |
| **Passes** | Who had a pass where and when. For bathrooms only while the pass is open: afterwards the name is removed, because visits can hint at health |
| **Names, emails, grades, classes** | Children's personal data |
| **Change history** | Has to be believable in a dispute |
| **Sign-ins**, above all administrators' | One administrator account opens a whole school |
| **The permission to read a school's Google list** | Names and emails of everyone there |
| **The Clever client secret** | Opens the lists of every district that shares with RealPass |
| **Staying available** | If it is down, students still need to go. **Every school needs a paper fallback** |

There is deliberately little to steal: no grades, addresses, photos, phone numbers, health records or camera pictures, and no location beyond "has a pass to the library".

## Where trust changes

```mermaid
flowchart LR
  P["Anyone on the internet"] -->|1| W["Web server"]
  U["Signed-in person"] -->|2| W
  D["Doorway sensor, gateway"] -->|3| W
  W -->|4| DB[("Database")]
  W -->|5| G["Google, Clever, email"]
  O["Whoever runs the server"] -->|6| DB
```

At each number something less trusted talks to something more trusted, and something checks it: (1) sign-in and limits, (2) role, record and school on every request, (3) a key for its own doors or cameras, (4) one school at a time, (5) signed answers over HTTPS, (6) **people and passwords: technology helps least here**.

## 1. Students

Curious, inventive, many, and already inside. The likeliest "attackers", mostly harmless ones.

| They try to | What stops it | What is left |
|---|---|---|
| Give themselves a pass, approve one, change a limit | The role and record are checked on the server. Hiding buttons plays no part | — |
| See where someone else is or was | They are only sent a number of people out, with no names | Someone who sees a friend leave and the number go up can guess. True in any hallway |
| Use a friend's or teacher's open screen | Idle sign-out; password again before serious changes | **An unlocked teacher's laptop can approve passes until it goes idle.** Teach teachers to lock it |
| Guess a password | 8 tries, then a wait. Easy passwords are refused | Passwords shared between friends |
| Lock a teacher out on purpose with wrong guesses | Browsers used before have their own tries | A teacher on a brand-new device waits up to 15 minutes |
| Send a prank: script in a name or note | Shown as text only, and the page runs no foreign scripts | Rude words. Notes show who wrote them |
| Share a pass code or screenshot | Codes are for one pass, end with it, and staff see the name | Someone who doesn't compare name and face |
| Report "back" while still outside | A teacher confirms the return. Not confirmed is shown, **not treated as proof of anything** | RealPass knows pass times, not where a person is |

## 2. Teachers and hall monitors

Trusted, but can be careless, curious or angry.

| Risk | What stops it | What is left |
|---|---|---|
| Looking up students who aren't theirs | Teachers get full details of their own class only. Others: only who is out now, without the reason. Hall monitors: the same | **Looking isn't written down**, only changing is |
| Changing rules or history | Not allowed; the database refuses to edit history | — |
| Leaving the job and still signing in | **Removing someone ends their access at once** | Somebody has to remove them. With nightly updates from Google or Clever this happens by itself |
| Reused or stolen password | Two-step sign-in, which a school can require of staff | Off unless the school turns it on |

## 3. Administrators

Can do everything at their school. The question is damage control.

| Risk | What stops it | What is left |
|---|---|---|
| A curious or malicious administrator | Exports, erasures, links and rule changes are written down for good, with a name. Password again for the worst ones | **They can still read everything at their school.** That is the job. A second administrator should look at the history now and then |
| Making themselves an account as a teacher or student | A reset link is recorded, and the person notices: they are signed out | It is possible, and visible |
| A mistake with a list of people | A preview, exact counts, and a stop when many would leave | Confirming without reading. The nightly backup is the way back |
| Reaching another school | Four layers ([multi-tenancy.md](../multi-tenancy.md)) | — |

## 4. Outside attackers

| They try to | What stops it | What is left |
|---|---|---|
| Guess or try stolen passwords (from other websites' leaks) | Limits per account and address; two-step sign-in | RealPass doesn't check against lists of leaked passwords |
| Trick someone into typing their password on a fake page | Two-step sign-in, and Google or Clever, help | **Codes from an app can be tricked out of people too.** Only passkeys would really stop it; RealPass has none |
| Database commands in text fields | Values never become commands | — |
| Scripts in the page | Escaped text plus a strict page policy | A hole in React or Next.js itself |
| Act through someone's open session from another website | Own header, same address, `SameSite` cookie | — |
| Read the traffic | HTTPS with HSTS | The first visit ever, unless the domain is put on browsers' preload list |
| Forge an answer from Google | Signature, receiver, age and one-time numbers are checked; bound to the browser that started | — |
| Forge an answer from Clever | Bound to the browser that started; the code is swapped directly with Clever, with our secret; a login that starts on Clever's page is started again by us | — |
| Put somebody else's email on a Clever account | Clever's emails open nothing by themselves: the school's list or the RealPass password has to agree | A wrong *list*: whoever can edit the district's data in Clever can add people. They never become administrators |
| Get in through a package we use | Few packages, versions fixed by the lock file, a weekly check, Dependabot | **A brand-new malicious version.** Read what you update |
| Overload it | Limits on expensive things, small requests | **No protection against a large flood.** The hosting service or a service in front has to do that |
| Read the public code for ideas | Nothing secret is in it | The repository is public. Consider making it private |

## 5. Stolen accounts and keys

| What is stolen | What they get | How to notice | What to do |
|---|---|---|---|
| A student's sign-in | That student's passes | A sign-in from an unknown network, or at an odd hour, in the history | Sign out everywhere, reset link |
| A teacher's | One class, and who is out | The same | The same, and two-step |
| An administrator's | **One whole school** | The same; new administrators, exports | The same; look through the history; a school's data was exposed: get advice about your duty to report it |
| A doorway sensor's or gateway's key | Wrong counts at its own doors or areas | Odd numbers | Turn the device off |
| `CLEVER_CLIENT_SECRET` | **Names and more of every district that shares with RealPass**, directly from Clever | Clever's own logs | Make a new one in Clever's dashboard, tell Clever and the districts |
| A district administrator's Clever account | May log in to apps as other people, if Clever allows it | RealPass can't tell ([clever.md](../clever.md#good-to-know)) | Suspend in Clever, sign out everywhere |
| The school's Google account | What Google allows; for RealPass, sign-in as that person | Google's own alerts | Suspend at Google, then sign out everywhere in RealPass |
| `REALPASS_SECRET_KEY` alone | Nothing without the database | — | Change it ([deployment.md](../deployment.md)) |
| A backup file alone | Nothing without its key | — | Change the backup key |
| **The database password or the server** | **Every school** | Hosting service's alerts | Shut it off, change every key and password, end all sessions, get professional help, tell the schools |

**There is no automatic warning about odd behaviour inside RealPass**, such as an administrator signing in at 3 a.m. from another country. The history shows it to someone who looks.

## 6. Cameras, gateways and sensors

RealPass itself never gets a picture. A school that connects cameras runs a gateway in its own network ([cameras-and-sensors.md](../cameras-and-sensors.md)). It is the only part that sees pictures, so it is the part worth attacking.

| Somebody tries to | What stops it | What is left |
|---|---|---|
| Watch students through RealPass | There is no picture in RealPass, and no field that could carry one. The gateway's setup page gives one still at a time, to someone with its password, at most every 5 seconds | Whoever has that password and patience can look at stills. Turn the page off after setup |
| Use it to watch bathrooms | Names are checked, areas for cameras can't be private places, an administrator confirms every view, and a gateway's numbers are refused for bathrooms | **An administrator who confirms something false.** The confirmation keeps their name. Somebody else should look at the views, too |
| Follow one student | Positions only, inside one view, for 30 seconds at most, never sent | Someone who looks at the *school's own* camera system can. RealPass changes nothing about that |
| Steal the gateway | Camera passwords are encrypted; no pictures are on it. Turning it off in RealPass ends its key | **The key to those passwords is on the same disk** unless kept elsewhere. Encrypt the disk; change the cameras' passwords |
| Send false counts with a stolen key | One gateway, its own cameras, its own areas. Old, future and repeated messages are refused | Wrong numbers in those areas until someone notices. That is why no number ever says "empty" |
| Fool a camera: cover it, turn it, hold a photo in front | Covered, dark, frozen and turned are noticed within about half a minute | A slow turn; a printed crowd counts as a crowd |
| Break in through a camera's answers | Size limits, a careful XML reader, only the camera's own address is ever asked, video is opened as a network stream only | **A hole in FFmpeg.** It reads whatever the camera sends. Keep it updated, and cameras in a separate network |
| Get in from the internet | The gateway opens no door to the outside | — |
| Read the traffic to the cameras | Nothing in the software: most cameras only talk unencrypted | A separate network for cameras. Really |
| Swap the model | Its checksum is checked every time it is loaded | Somebody who can write to the gateway's disk can change both |

**Emergency Secure Mode** can hurt people if it is believed too much. That is why no device can make it say "empty", a person's check ends after 10 minutes, and no sentence in it says "safe" ([secure-mode.md](../secure-mode.md)). What is left: someone in a hurry who reads "unknown" as "empty". Practise it.

An elapsed time or a count never proves where a person is or what they did, and RealPass takes no action against anyone by itself.

## What to do first, in order

1. Two-step sign-in for all administrators.
2. A strong, unique password for the database, the hosting account and GitHub, each with two-step sign-in.
3. Backups copied to another place, with their key somewhere else.
4. An independent penetration test before real students.
5. A written plan for a leak: who decides, who tells the schools, within how many hours.

Open points, each with a severity: [remaining-risks.md](remaining-risks.md).
