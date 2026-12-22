# Is it ready for real schools?

**No. Not yet.** The software is ready for a **trial with made-up people** on a real server. Before the first real student, everything under "Must" has to be done. Most of it can't be done with code.

## Where it stands

| Area | State | Why |
|---|---|---|
| Passes, rules, screens for each role | 🟢 Ready for a trial | Built and tested, on phones and computers |
| Signing in, permissions | 🟢 Ready for a trial | Built and tested; not checked by anyone independent |
| Keeping schools apart | 🟢 Ready for a trial | Four layers, tested; the same |
| Backups and restoring | 🟡 Partly | Works and is tested. Copies elsewhere and a practised restore are missing |
| Hosting, HTTPS | 🟡 Partly | Everything is prepared; never run on a public server |
| Watching it | 🟡 Partly | Built. The alerts need your addresses |
| Google | 🟡 Partly | Built, tested against a stand-in. Needs credentials and a real test |
| Email | 🟡 Partly | Built, tested with a test mail server. Needs a provider |
| Clever | 🟡 Partly | Built, tested against a stand-in. Needs an agreement with Clever, a test in its sandbox and its certification |
| Independent security test | 🔴 Missing | |
| Law, privacy, contracts | 🔴 Missing | |
| Emergency Secure Mode | 🟡 Partly | Built and tested. Never practised with a school, a police or a fire department |
| Doorway sensors | 🟡 Partly | Built, tested with made-up messages. **No real sensor was connected** |
| Hallway cameras | 🔴 Not ready for a school | The gateway is built and tested with stand-ins. It counted well in one public video. **No real camera, no Jetson, no accuracy measured in a hallway**, no legal review |

## Must be done before the first real student

**You decide or arrange**

- [ ] A lawyer has reviewed privacy policy, terms and the data agreement for schools
- [ ] An independent penetration test, its findings fixed, and tested again
- [ ] The name. "PassSmart" is close to SmartPass, an existing hall-pass product; "RealPass" hasn't been checked either. Ask a trademark lawyer
- [ ] A hosting company that signs a data agreement and says where the data is
- [ ] A one-page plan for a leak
- [ ] Who answers when a school calls at 8 a.m.

**On the server**

- [ ] Installed with [deployment.md](deployment.md), `https://YOUR-DOMAIN/api/health` says `{"ok":true}`
- [ ] Disk encryption is on for the database
- [ ] `REALPASS_SECRET_KEY` and `REALPASS_BACKUP_KEY` are in a password manager, not only on the server
- [ ] Backups are copied to another company every day
- [ ] **A restore has been practised** on that server, and its time written down
- [ ] A test error reached you (`REALPASS_ERROR_WEBHOOK`), and so did a test outage
- [ ] The demo schools are off
- [ ] Two-step sign-in is on for the hosting account, GitHub, the domain, the email provider and every RealPass administrator
- [ ] An email from RealPass arrived in a normal inbox, not in spam
- [ ] If Google or Clever is used: the checklist in [google.md](google.md) or [clever.md](clever.md) is done

**With the school**

- [ ] The agreement is signed; families have been told as the law requires
- [ ] Two administrators, both with two-step sign-in
- [ ] They set up the bell schedule, places and rules, and know that paper passes are the fallback
- [ ] They know what RealPass can't say: where a student is, or that they did something wrong

**Only if the school wants sensors or cameras.** RealPass works without them; start without them.

- [ ] A lawyer looked at exactly this: counting people with cameras in a school, in that state
- [ ] The school board said yes in writing, and families were told
- [ ] The camera, the computer and the sensor were tried outside a school first, in the order in [hardware.md](hardware.md#what-to-try-first-in-this-order)
- [ ] A model was chosen and its licence read. The FFmpeg question in [hardware.md](hardware.md#licences-to-look-at-before-selling-this) is answered
- [ ] Cameras and gateway have their own part of the network, checked by the school's IT
- [ ] **Two people looked at every camera's view.** None shows a bathroom, its entrance, or a changing area
- [ ] At least two weeks in test mode, with somebody counting along at busy and quiet times. The difference is written down, and the school accepts it
- [ ] Alerts about crowds were tried with a real crowd, and staff know what to do with one
- [ ] Secure Mode was practised as a drill. Everyone knows that "unknown" doesn't mean "empty"
- [ ] Who looks after the gateway: updates, a broken camera, a stolen computer

## A sensible order

1. A server with made-up people. You and friends use it for two weeks.
2. The penetration test and the legal review, at the same time.
3. One school, a few classes, one month. Meet with them every week. **Passes only.**
4. The whole school. Then others.
5. Doorway sensors at one bathroom, in test mode. Cameras last, one hallway, in test mode.

## What was checked, and by whom

Everything was checked by its author, with automated tests ([test-report.md](test-report.md)) and by looking at the screens. That is a good start and not enough. Open points: [security/remaining-risks.md](security/remaining-risks.md).
