/**
 * RealPass server administration.
 *
 *   npm run db:migrate                      create or update the database (owner)
 *   npm run db:seed                         create the three demo schools (idempotent)
 *   npm run db:reset-demo -- RPS-DEMO-1042  wipe and reseed one demo school
 *   npm run db:import-sqlite -- FILE        one-time copy from the old SQLite database (owner)
 *   npm run school:create -- --name "Lincoln High School" --code LHS-2027 \
 *        --timezone America/Chicago --admin-email principal@example.org
 *   npm run account:reset -- --code LHS-2027 --email principal@example.org [--two-step-off]
 *        a reset link for someone nobody else at the school can help
 *   npm run maintenance                     remove what is past its retention time (the server also does this hourly)
 *   npm run erase-bathroom-history [-- --yes]  whose bathroom passes were from before migration 0008: how many, or erase them for good
 *   npm run roster:sync                     nightly update of people from Google and Clever, for schools that turned it on
 *   npm run db:backup -- [FOLDER] [--check] encrypted backup, old ones removed; --check also test-restores it (owner)
 *   npm run db:backup-check -- [FILE|FOLDER]  restore into a temporary database and compare (owner)
 *   npm run db:restore -- FILE              restore into a new, empty database (owner)
 *   npm run school:export -- --code CODE --out school.json          everything a school has (owner)
 *   npm run school:delete -- --code CODE --name "Exact name"        delete a school for good (owner)
 *   npm run keys:new                        a new random key for .env.local
 *   npm run keys:change                     save stored secrets with a new REALPASS_SECRET_KEY (owner)
 *
 * DATABASE_URL is the app's limited user. DATABASE_ADMIN_URL is the owner.
 */
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { serverReset } from "@/server/account";
import { eraseOldBathroomVisits } from "@/server/bathroom-privacy";
import { checkBackup, createBackup, listBackups, pruneBackups, restoreBackup } from "@/server/backup";
import { syncAll } from "@/server/connections";
import { closeDb, connect, getDb } from "@/server/db";
import { log } from "@/server/log";
import { finishJob, runMaintenance, startJob } from "@/server/maintenance";
import { migrate } from "@/server/migrate";
import { deleteSchool, exportSchool } from "@/server/records";
import { findSchoolByCode } from "@/server/repo";
import { createRealSchool, resetDemoSchool, seedDemoSchools } from "@/server/schools";
import { changeKey } from "@/server/secrets";
import { importSqlite } from "./import-sqlite";

// The same settings file the app reads in development. Real environment variables win.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const [command, ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function owner(): string {
  const url = process.env.DATABASE_ADMIN_URL?.trim();
  if (!url) throw new Error("DATABASE_ADMIN_URL is not set. This command needs the database owner. See \"Set up the database\" in README.md.");
  return url;
}

async function main() {
  switch (command) {
    case "migrate": {
      const applied = await migrate(owner(), process.env.DATABASE_URL?.trim());
      console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date.");
      return;
    }
    case "seed": {
      const created = await seedDemoSchools(getDb());
      console.log(created.length ? `Created demo schools: ${created.join(", ")}` : "Demo schools already exist.");
      return;
    }
    case "reset-demo": {
      const code = (rest[0] ?? "").toUpperCase();
      const school = await findSchoolByCode(getDb(), code);
      if (!school || !school.is_demo) throw new Error(`Not a demo school: ${code}`);
      await resetDemoSchool(getDb(), school.id);
      console.log(`Reset ${code}.`);
      return;
    }
    case "import-sqlite": {
      if (!rest[0]) throw new Error("Usage: npm run db:import-sqlite -- ./data/realpass.db");
      const { DatabaseSync } = await import("node:sqlite");
      const counts = await importSqlite(new DatabaseSync(rest[0], { readOnly: true }), owner());
      for (const [table, n] of Object.entries(counts)) console.log(`${table.padEnd(20)} ${n}`);
      console.log("Done. Keep the old file until you have checked the schools.");
      return;
    }
    case "create-school": {
      const name = flag("name");
      const code = flag("code");
      const timezone = flag("timezone") ?? "America/Chicago";
      const adminEmail = flag("admin-email");
      if (!name || !code || !adminEmail) throw new Error('Usage: npm run school:create -- --name "School name" --code CODE --admin-email you@school.org [--timezone America/Chicago]');
      const { inviteToken } = await createRealSchool(getDb(), { name, code, timezone, adminEmail, adminName: flag("admin-name") });
      const base = process.env.REALPASS_PUBLIC_URL?.replace(/\/$/, "") ?? "http://localhost:3000";
      console.log(`Created ${name} (${code.toUpperCase()}).`);
      console.log("Send this one-time link to the first administrator (valid 7 days). It sets their password:");
      console.log(`${base}/app/invite#token=${inviteToken}`);
      return;
    }
    case "account-reset": {
      const code = flag("code");
      const email = flag("email");
      if (!code || !email) throw new Error("Usage: npm run account:reset -- --code CODE --email person@school.org [--two-step-off]");
      const url = await serverReset(getDb(), code.toUpperCase(), email, rest.includes("--two-step-off"));
      console.log("Send this one-time link to that person only (valid 24 hours). It sets a new password:");
      console.log(url);
      return;
    }
    case "maintenance": {
      const r = await runMaintenance(getDb(), { force: true });
      console.log(`Removed ${r.removed} records that were due. ${r.failed ? `${r.failed} schools failed, see above.` : ""}`);
      if (r.failed) process.exitCode = 1;
      return;
    }
    case "erase-bathroom-history": {
      const go = rest.includes("--yes");
      let total = 0;
      for (const { id } of await getDb().all<{ id: string }>("SELECT id FROM (SELECT all_school_ids() AS id) s")) total += await eraseOldBathroomVisits(getDb(), id, go);
      if (go) console.log(`Erased who went from ${total} old bathroom passes. Which bathroom, when and for how long stays. Backups made before now still have the names until they are too old and removed.`);
      else console.log(`${total} old bathroom passes still say whose they were. Nothing was changed. To erase that for good: npm run erase-bathroom-history -- --yes`);
      return;
    }
    case "roster-sync": {
      await startJob(getDb(), "roster");
      const r = await syncAll(getDb());
      await finishJob(getDb(), "roster", r.stopped === 0, `${r.done} updated, ${r.stopped} stopped`);
      console.log(`${r.done} schools updated.${r.stopped ? ` ${r.stopped} stopped: their administrators see why in Settings, Google and Clever.` : ""}`);
      if (r.stopped) process.exitCode = 1;
      return;
    }
    case "backup": {
      const dir = rest.find((x) => !x.startsWith("--")) ?? process.env.BACKUP_DIR ?? "backups";
      await startJob(getDb(), "backup");
      try {
        const b = await createBackup(owner(), dir);
        const removed = await pruneBackups(dir, Number(process.env.BACKUP_KEEP_DAYS) || 35);
        const checked = rest.includes("--check") ? await checkBackup(b.file, owner()) : null;
        const note = `${Math.ceil(b.bytes / 1024)} KB${checked ? `, restored and checked in ${checked.seconds} s` : ""}`;
        await finishJob(getDb(), "backup", true, note);
        console.log(`${b.file} (${note})${removed.length ? `. Removed ${removed.length} old backups.` : ""}`);
      } catch (e) {
        log.error("backup failed", e);
        await finishJob(getDb(), "backup", false, "failed");
        throw e;
      }
      return;
    }
    case "backup-check": {
      const file = rest[0]?.endsWith(".backup") ? rest[0] : (await listBackups(rest[0] ?? process.env.BACKUP_DIR ?? "backups"))[0]?.file;
      if (!file) throw new Error("No backup found. Usage: npm run db:backup-check -- FILE-OR-FOLDER");
      const { manifest, seconds } = await checkBackup(file, owner());
      const rows = Object.values(manifest.rows).reduce((a, b) => a + b, 0);
      console.log(`${file} is good: restored into a temporary database in ${seconds} s. ${Object.keys(manifest.rows).length} tables and ${rows} rows all match, as of ${new Date(manifest.takenAt).toISOString()}.`);
      return;
    }
    case "restore": {
      if (!rest[0]) throw new Error("Usage: npm run db:restore -- FILE   (DATABASE_ADMIN_URL must name a new, empty database)");
      const m = await restoreBackup(rest[0], owner(), process.env.DATABASE_URL?.trim());
      console.log(`Restored everything as of ${new Date(m.takenAt).toISOString()}. Now run: npm run db:migrate`);
      return;
    }
    case "export-school": {
      const [code, out] = [flag("code"), flag("out")];
      if (!code || !out) throw new Error("Usage: npm run school:export -- --code CODE --out school.json");
      writeFileSync(out, JSON.stringify(await exportSchool(owner(), code), null, 2), { mode: 0o600, flag: "wx" });
      console.log(`Wrote ${out}. It holds student records: store and send it safely.`);
      return;
    }
    case "delete-school": {
      const [code, name] = [flag("code"), flag("name")];
      if (!code || !name) throw new Error('Usage: npm run school:delete -- --code CODE --name "Exact school name"   (this cannot be undone)');
      const r = await deleteSchool(owner(), code, name);
      console.log(`Deleted ${r.name} and its ${r.rows} records. Backups made before now still hold them until they are too old and removed.`);
      return;
    }
    case "new-key":
      console.log(randomBytes(32).toString("base64"));
      return;
    case "change-key": {
      const db = connect(owner(), { max: 1 });
      const n = await changeKey(db).finally(() => db.close());
      console.log(`${n} stored secrets saved with the new key. REALPASS_SECRET_KEY_OLD is no longer needed.`);
      return;
    }
    default:
      console.log("Commands: account-reset | maintenance | erase-bathroom-history | backup | backup-check | restore | export-school | delete-school | new-key | change-key | migrate | seed | reset-demo CODE | import-sqlite FILE | create-school --name --code --admin-email [--timezone]");
      process.exitCode = command ? 1 : 0;
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(closeDb);
