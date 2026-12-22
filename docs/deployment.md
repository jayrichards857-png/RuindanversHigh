# Deployment

How to put RealPass on a server, change it and keep an eye on it. No version of RealPass has been deployed yet. Before real student data goes in, read [production-readiness.md](production-readiness.md).

## What runs

| Part | What it is |
|---|---|
| **App** | The website, the app and its API. Keeps nothing on disk, so you can run several |
| **PostgreSQL 16** | Everything RealPass knows |
| **Caddy** | Receives visitors, gets the HTTPS certificate and passes requests to the app |
| **Jobs** | Commands that change the database: `db:migrate` before each start, a checked backup and then the update of people from Google and Clever every 24 hours, and what you run by hand |

The app uses a limited database user. The database owner's password goes only to the jobs.

## On one machine, with Docker

You need a Linux machine with Docker, ports 80 and 443 open, and a domain name that points to it.

```bash
cp deploy/.env.example deploy/.env
```

Fill in `deploy/.env`; the file says how to make each value. **Put copies of `REALPASS_SECRET_KEY` and `REALPASS_BACKUP_KEY` in a password manager.** Then:

```bash
docker compose -f deploy/compose.yaml up -d --build
```

This makes the database, creates the tables, starts the app, gets a certificate and makes the first backup. To check it:

```bash
curl https://YOUR-DOMAIN/api/health
```

It should answer `{"ok":true}`. Create a school; this prints a one-time link for its first administrator:

```bash
docker compose -f deploy/compose.yaml run --rm jobs npm run -s school:create -- --name "Lincoln High School" --code LHS-2027 --timezone America/Chicago --admin-email principal@example.org --admin-name "Pat Principal"
```

## Updating

```bash
git pull
```

```bash
docker compose -f deploy/compose.yaml up -d --build
```

Tables are updated first. If that fails, the old app keeps running and nothing changes, because each migration is saved completely or not at all. Make a backup first when the update has a new file in `db/migrations`:

```bash
docker compose -f deploy/compose.yaml run --rm jobs npm run -s db:backup -- --check
```

**Going back:** check out the previous version and run the update command again. If the newer version changed the tables, restore the backup as well ([backup-and-recovery.md](backup-and-recovery.md)).

## Hosting services instead

A service that runs containers plus a managed PostgreSQL 16 is less work than your own machine, because someone else looks after the database, disks and updates. Use the `app` image from the `Dockerfile` and:

1. Run the `jobs` image with `npm run -s db:migrate` before each new version.
2. Set the variables from [the README](../README.md#environment-variables). Give `DATABASE_ADMIN_URL` to the jobs only.
3. Add `?sslmode=verify-full` to both database addresses. In production RealPass refuses to connect to another machine without it.
4. Turn on **encryption at rest** and **point-in-time recovery** for the database. RealPass doesn't encrypt the database's own disk; the hosting service or the machine's disk encryption does.
5. Set `REALPASS_TRUSTED_PROXIES` to the number of proxies in front of the app. If it is wrong, limits on password guessing per address don't work properly.
6. Run `npm run -s db:backup -- --check` every night with the `jobs` image, and set `BACKUP_EXPECTED_HOURS=26` on the app.
7. If schools use people from Google or Clever, run `npm run -s roster:sync` after the backup. Setting them up: [google.md](google.md), [clever.md](clever.md).

Student data has legal rules (FERPA, COPPA and state laws in the US). Choose a host that signs a data-processing agreement and says where data is stored.

## Secrets

- They live in `deploy/.env` or the host's secret settings, never in the code. `.env*` files are ignored by git and left out of the images, and every push is scanned for keys.
- **Changing a database password:** put the new `APP_DB_PASSWORD` in the settings and run the update command. `db:migrate` gives the app's user the new password. The owner's password (`POSTGRES_PASSWORD`) must first be changed in the database itself: `ALTER ROLE postgres PASSWORD '…'`.
- **Changing `REALPASS_SECRET_KEY`:** move the old value to `REALPASS_SECRET_KEY_OLD`, set a new one, restart, and run `npm run -s keys:change` with the jobs image. It saves everything with the new key. Then remove the old one.
- **Changing `REALPASS_BACKUP_KEY`:** older backups still need the old key. Keep it as long as you keep them.

## Watching it

| What | How you hear about it |
|---|---|
| Server errors | `REALPASS_ERROR_WEBHOOK`: a chat webhook or error tracker. Messages contain no names, emails or typed text |
| A backup that failed, got stuck or never ran | The same webhook, within an hour |
| The site is down, or its certificate ends within 10 days | `.github/workflows/uptime.yml`, once the repository variable `UPTIME_URL` is set. GitHub can be late, so use a real uptime service as well |
| Security problems in packages | The weekly run of `.github/workflows/checks.yml`, and Dependabot's pull requests |
| Who signed in, failed to, or changed something | In the app: **Change history**, per school |

Logs: `docker compose -f deploy/compose.yaml logs app`. In production each line is one JSON object.

## How many people one server can take

Measured with `tests/load.mjs`: 2,500 people with RealPass open at once on one app process, 95% of refreshes under 71 ms, on a 4-core test machine that also ran the database and the test. That is a simulation on one machine, not a promise about your host. More app processes can share one database; `DATABASE_POOL_MAX` × processes must stay under the database's connection limit (100 by default).

## What was tested, and how

- The images are built, started together and called over HTTPS by the *Container images build* check on GitHub.
- Joining, sign-in, email and cookies were tried in a browser through Caddy with the same settings as in `deploy/`, using a certificate for `localhost`.
- **Not tested:** a public domain with a real certificate, a managed database, and any specific hosting service.

## Cameras and sensors

They aren't part of the server. A school that wants cameras runs the gateway on its own computer: [cameras-and-sensors.md](cameras-and-sensors.md#installing-a-gateway). It calls this server over HTTPS, so nothing here has to be changed or opened. If you limit who may reach the server, let the school's address through.
