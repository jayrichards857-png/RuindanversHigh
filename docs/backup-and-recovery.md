# Backup and recovery

## What happens by itself

With `deploy/compose.yaml`, every 24 hours HallTempo:

1. writes the whole database into one encrypted file (AES-256, key: `REALPASS_BACKUP_KEY`);
2. restores that file into a temporary database and compares every table with what was backed up;
3. removes files older than 35 days (`BACKUP_KEEP_DAYS`). The newest three always stay.

If a backup fails, gets stuck or never starts, the app reports an error (see *Watching it* in [deployment.md](deployment.md)).

**You can lose up to 24 hours of changes.** If that is too much, use a managed database with point-in-time recovery and keep these backups as a second, independent copy.

## What you must do yourself

- **Copy the files to another place**, for example storage at another company. A backup on the same machine is lost with the machine. This copies the folder out:

  ```bash
  docker compose -f deploy/compose.yaml cp backups:/backups ./realpass-backups
  ```

  The files are encrypted, so the storage company can't read them.
- **Keep `REALPASS_BACKUP_KEY` and `REALPASS_SECRET_KEY` somewhere else than the backups.** Without the first, no backup can be opened, by anyone. Without the second, everyone has to set up two-step sign-in again and Google or Clever has to be reconnected.
- **Practise a restore** before the first school starts, and once a term. Write down how long it took.

## Restoring

A restore always goes into a **new, empty** database. It refuses one that has tables, so it can't destroy anything.

1. Stop the app, so nobody changes data you are about to replace:

   ```bash
   docker compose -f deploy/compose.yaml stop app backups
   ```

2. Make a new database next to the old one:

   ```bash
   docker compose -f deploy/compose.yaml exec db createdb -U postgres realpass_new
   ```

3. In `deploy/compose.yaml`, change `/realpass` at the end of both database addresses to `/realpass_new`.

4. See which backups there are:

   ```bash
   docker compose -f deploy/compose.yaml run --rm jobs ls -l /backups
   ```

5. Restore one:

   ```bash
   docker compose -f deploy/compose.yaml run --rm jobs npm run -s db:restore -- /backups/FILE.backup
   ```

6. Start again. This also applies migrations newer than the backup:

   ```bash
   docker compose -f deploy/compose.yaml up -d
   ```

7. Sign in and look at the newest passes and the change history. Keep the old database until you are sure.

On a new machine: set up as in [deployment.md](deployment.md) with the **same two keys**, copy the file into the `backups` volume, then follow the steps above.

## After a restore

- People who were signed in when the backup was made may be signed in again. If you restored because someone broke in, sign everyone out by emptying the sessions: `TRUNCATE sessions;` as the database owner. Then change every password and key in `deploy/.env`.
- Students erased after the backup was made are back. Erase them again: the sign-in record of the lost period is gone too, so keep your own note of erasure requests.

## Other ways data leaves

| Command | For |
|---|---|
| `npm run school:export -- --code CODE --out FILE` | A school that wants its data or is leaving. No passwords or keys |
| `npm run school:delete -- --code CODE --name "Exact name"` | Deleting a school for good. Old backups still contain it until they age out |
| **Download records** and **Erase records** on a student's page | One student, by an administrator |

## What was tested

Automatically, on every change: a full backup and restore, that the restored copy works with the app, that a damaged, cut-off or changed file and a wrong key are refused before anything is restored, and that old files are removed correctly (`tests/unit/operations.test.mjs`). The same commands were also run by hand.

**Not tested:** a very large database, and a restore by someone who isn't the developer. The second is worth doing: it shows whether this page is clear.
