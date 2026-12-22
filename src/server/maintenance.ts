/**
 * Housekeeping that keeps RealPass's promises about how long things are kept.
 * Runs every hour inside the server (src/instrumentation.api.ts), or by hand
 * with `npm run maintenance`. Several servers can share one database: only
 * the first to ask in an hour does the work.
 */
import type { Settings } from "@/lib/types";
import { inSchool, lockSchool, type Db, type Tx } from "./db";
import { log } from "./log";
import { removeStudent } from "./records";
import { purgeExpired } from "./repo";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Notes that a job starts, unless it already ran within `everyMs`. */
export async function startJob(db: Db, job: string, everyMs = 0, now = Date.now()): Promise<boolean> {
  const mine = await db.tx(null, (t) =>
    t.run("INSERT INTO job_runs (job, started_at) VALUES ($1, $2) ON CONFLICT (job) DO UPDATE SET started_at = $2, finished_at = NULL, ok = NULL, note = NULL WHERE job_runs.started_at <= $3", [job, now, now - everyMs]),
  );
  return mine > 0;
}
export const finishJob = (db: Db, job: string, ok: boolean, note: string) => db.tx(null, (t) => t.run("UPDATE job_runs SET finished_at = $2, ok = $3, note = $4 WHERE job = $1", [job, Date.now(), ok, note]));

/** One school at a time, each in its own short transaction, so nobody waits long. Returns how many records went. */
export async function cleanSchool(db: Db, schoolId: string, now = Date.now()): Promise<number> {
  return inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const row = await t.one<{ settings_json: Settings; clock_offset: number; is_demo: boolean }>(
      "SELECT st.settings_json, (r.meta_json ->> 'clockOffset')::numeric::float8 AS clock_offset, s.is_demo FROM schools s JOIN school_settings st ON st.school_id = s.id JOIN school_runtime r ON r.school_id = s.id WHERE s.id = $1",
      [schoolId],
    );
    let gone = 0;
    // Demo schools start again by themselves; their fictional records only need the sign-in clean-up below.
    if (row && !row.is_demo) gone += await purgeExpired(t, schoolId, row.settings_json, now + row.clock_offset);
    if (row && !row.is_demo) gone += await forgetLeavers(t, schoolId);
    // Long enough to notice any repeat: older messages are refused anyway (lib/edge-contract.ts).
    gone += await t.run("DELETE FROM device_events WHERE school_id = $1 AND received_at < $2", [schoolId, now - 2 * DAY]);
    gone += await t.run("DELETE FROM test_events WHERE school_id = $1 AND received_at < $2", [schoolId, now - 7 * DAY]);
    gone += await t.run("DELETE FROM device_enrollments WHERE school_id = $1 AND expires_at < $2", [schoolId, now]);
    gone += await t.run("DELETE FROM area_flow WHERE school_id = $1 AND bucket < $2", [schoolId, now - 90 * DAY]);
    gone += await t.run("DELETE FROM sessions WHERE school_id = $1 AND expires_at < $2", [schoolId, now]);
    gone += await t.run("DELETE FROM account_tokens WHERE school_id = $1 AND expires_at < $2", [schoolId, now]);
    gone += await t.run("DELETE FROM known_browsers WHERE school_id = $1 AND expires_at < $2", [schoolId, now]);
    gone += await t.run("DELETE FROM invitations WHERE school_id = $1 AND coalesce(accepted_at, revoked_at, expires_at) < $2", [schoolId, now - 30 * DAY]);
    return gone;
  });
}

/** Students who were removed, once their last pass has aged out: their name and account go too. */
async function forgetLeavers(t: Tx, schoolId: string): Promise<number> {
  const left = await t.all<{ id: string; name: string }>(
    `SELECT s.id, s.first_name || ' ' || s.last_name AS name FROM students s JOIN memberships m ON m.school_id = s.school_id AND m.student_id = s.id AND m.status = 'removed'
      WHERE s.school_id = $1 AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.school_id = s.school_id AND p.student_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM access_events a WHERE a.school_id = s.school_id AND a.type = 'member.removed' AND a.target = s.first_name || ' ' || s.last_name AND a.at > $2) LIMIT 200`,
    [schoolId, Date.now() - 30 * DAY],
  );
  for (const s of left) await removeStudent(t, s.id, s.name);
  return left.length;
}

/**
 * A backup that fails says so itself. One that never starts says nothing, so
 * the app looks for it. BACKUP_EXPECTED_HOURS: how old the last good backup may be.
 */
export async function backupProblem(db: Db, now = Date.now(), hours = Number(process.env.BACKUP_EXPECTED_HOURS) || 0): Promise<string | null> {
  if (!hours) return null;
  const last = await db.one<{ started_at: number; finished_at: number | null; ok: boolean | null }>("SELECT started_at, finished_at, ok FROM job_runs WHERE job = 'backup'");
  if (!last) return "No backup has been made yet.";
  if (last.ok === false) return "The last backup failed.";
  const age = Math.floor((now - (last.finished_at ?? last.started_at)) / HOUR);
  if (!last.finished_at && age >= 3) return "The last backup started but never finished.";
  return age >= hours ? `The last good backup is ${age} hours old.` : null;
}

/** Everything that is due. One school's problem doesn't stop the others. */
export async function runMaintenance(db: Db, { force = false, now = Date.now() } = {}): Promise<{ ran: boolean; removed: number; failed: number }> {
  if (!(await startJob(db, "maintenance", force ? 0 : 55 * 60_000, now))) return { ran: false, removed: 0, failed: 0 };
  let removed = 0;
  let failed = 0;
  for (const { id } of await db.all<{ id: string }>("SELECT all_school_ids() AS id")) {
    try {
      removed += await cleanSchool(db, id, now);
    } catch (e) {
      failed++;
      log.error("maintenance failed for a school", e, { school: id });
    }
  }
  // Rows someone is counting on right now are skipped and go next time.
  removed += await db.tx(null, (t) => t.run("DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE expires_at < $1 FOR UPDATE SKIP LOCKED)", [now]));
  const backup = await backupProblem(db, now);
  if (backup) log.error("backups need attention", new Error(backup));
  await finishJob(db, "maintenance", failed === 0, `${removed} removed, ${failed} schools failed`);
  return { ran: true, removed, failed };
}

const g = globalThis as unknown as { __realpassJobs?: NodeJS.Timeout };

/** Starts the hourly job in this server process. */
export function scheduleMaintenance(getDb: () => Db) {
  if (g.__realpassJobs) return;
  const tick = () => void Promise.resolve().then(() => runMaintenance(getDb())).catch((e) => log.error("maintenance could not run", e));
  g.__realpassJobs = setInterval(tick, 10 * 60_000); // asks often, so another server takes over soon if one stops
  g.__realpassJobs.unref();
  setTimeout(tick, 20_000).unref();
}
