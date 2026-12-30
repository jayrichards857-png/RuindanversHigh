// Upkeep: what is past its time goes, backups really restore, families can
// get or erase their records, a school can leave, and logs hold no names.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { PASSWORD, call, newDatabase, newSchool, openApp } from "./helpers.mjs";

process.env.REALPASS_BACKUP_KEY = randomBytes(32).toString("base64");
const app = await openApp();
const { routes: r, sql, getDb } = app;
const [A, B] = await Promise.all([newSchool(app, "AAA-1"), newSchool(app, "BBB-1")]);
const dir = mkdtempSync(join(tmpdir(), "realpass-backup-test-"));
after(async () => {
  await app.cleanup();
  rmSync(dir, { recursive: true });
});

const { backupProblem, finishJob, runMaintenance, startJob } = await import("@/server/maintenance");
const { checkBackup, createBackup, listBackups, pruneBackups, restoreBackup } = await import("@/server/backup");
const { deleteSchool, exportSchool } = await import("@/server/records");
const DAY = 24 * 60 * 60_000;
const { one, all, run } = sql;
const count = async (table, school) => (await one(`SELECT count(*) AS n FROM ${table} WHERE school_id = ?`, school.schoolId)).n;
const command = (s, cookie, body) => call(r.command, { cookie, body });
const state = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;

async function takePass(s) {
  // Urgent: routine passes are refused at some times of the real day, and this must work at any time.
  const made = await command(s, s.student, { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true });
  assert.equal(made.status, 200, JSON.stringify(made.data));
}
await Promise.all([takePass(A), takePass(B)]);

describe("the hourly clean-up", () => {
  test("removes what is past its time, in every school, and nothing else", async () => {
    // Finish both passes, and make A's older than its school's retention time.
    await run("UPDATE passes SET status = 'returned'");
    await run("UPDATE passes SET requested_at = requested_at - ? WHERE school_id = ?", 4000 * DAY, A.schoolId);
    await run("UPDATE sessions SET expires_at = 1 WHERE school_id = ? AND membership_id IN (SELECT id FROM memberships WHERE role = 'teacher')", B.schoolId);
    await run("UPDATE invitations SET accepted_at = ? WHERE school_id = ?", Date.now() - 31 * DAY, A.schoolId);
    await run("INSERT INTO rate_limits (key, count, window_start, expires_at) VALUES ('old', 1, 1, 1)");
    const first = await runMaintenance(getDb());
    assert.deepEqual([first.ran, first.failed], [true, 0]);
    assert.ok(first.removed > 0);
    assert.deepEqual([await count("passes", A), await count("passes", B)], [0, 1]);
    assert.deepEqual([await count("invitations", A), await count("invitations", B)], [0, 3]);
    assert.equal((await one("SELECT count(*) AS n FROM sessions WHERE expires_at < ?", Date.now())).n, 0);
    assert.equal((await one("SELECT count(*) AS n FROM rate_limits WHERE expires_at < ?", Date.now())).n, 0);
    assert.equal((await call(r.state, { method: "GET", cookie: A.admin })).status, 200, "people stay signed in");
  });

  test("several servers asking at once do the work once an hour", async () => {
    const many = await Promise.all(Array.from({ length: 6 }, () => runMaintenance(getDb())));
    assert.equal(many.filter((m) => m.ran).length, 0);
    await run("UPDATE job_runs SET started_at = started_at - ?", 2 * 60 * 60_000);
    const later = await Promise.all(Array.from({ length: 6 }, () => runMaintenance(getDb())));
    assert.equal(later.filter((m) => m.ran).length, 1);
    assert.equal((await one("SELECT ok FROM job_runs WHERE job = 'maintenance'")).ok, true);
  });

  test("a backup that is missing, stuck, failed or too old is noticed", async () => {
    const db = getDb();
    const HOUR = 60 * 60_000;
    const later = (h) => backupProblem(db, Date.now() + h * HOUR, 26);
    await run("DELETE FROM job_runs WHERE job = 'backup'");
    assert.equal(await backupProblem(db), null, "off unless BACKUP_EXPECTED_HOURS is set");
    assert.match(await later(0), /No backup has been made/);
    await startJob(db, "backup");
    assert.equal(await later(1), null);
    assert.match(await later(4), /never finished/);
    await finishJob(db, "backup", true, "ok");
    assert.equal(await later(25), null);
    assert.match(await later(27), /27 hours old/);
    await finishJob(db, "backup", false, "failed");
    assert.match(await later(0), /failed/);
  });
});

describe("backups", () => {
  test("a backup is encrypted, restores completely, and the restored copy works", async () => {
    const b = await createBackup(app.database.admin, dir);
    const bytes = readFileSync(b.file);
    for (const secret of ["AAA-1", "admin@aaa-1.test", "PGDMP", "Student"]) assert.ok(!bytes.includes(secret), `${secret} can be read in the file`);
    assert.equal(b.manifest.rows.schools, (await one("SELECT count(*) AS n FROM schools")).n);

    const checked = await checkBackup(b.file, app.database.admin);
    assert.deepEqual(checked.manifest.rows, b.manifest.rows);
    assert.equal((await one("SELECT count(*) AS n FROM pg_database WHERE datname LIKE 'realpass_check_%'")).n, 0, "the temporary database is gone");

    const target = await newDatabase({ migrated: false });
    try {
      await restoreBackup(b.file, target.admin, target.app);
      const { connect, databaseProblems, inSchool } = await import("@/server/db");
      const copy = connect(target.app, { max: 1 });
      try {
        assert.deepEqual(await databaseProblems(copy), [], "the app accepts the restored database");
        const seen = await inSchool(copy, A.schoolId, (t) => t.all("SELECT DISTINCT school_id FROM memberships"));
        assert.deepEqual(seen.map((x) => x.school_id), [A.schoolId], "schools are still kept apart");
        await assert.rejects(inSchool(copy, A.schoolId, (t) => t.run("DELETE FROM audit_events")), /permission denied/);
      } finally {
        await copy.close();
      }
      await assert.rejects(restoreBackup(b.file, target.admin), /already has tables/, "never over an existing database");
    } finally {
      await target.drop();
    }
  });

  test("a damaged file, a changed file, a cut-off file and a wrong key are all refused before anything is restored", async () => {
    const { file } = (await listBackups(dir))[0];
    const good = readFileSync(file);
    const bad = join(dir, "bad.backup");
    const flipped = Buffer.from(good);
    flipped[Math.floor(good.length / 2)] ^= 1;
    for (const bytes of [flipped, good.subarray(0, good.length - 500), Buffer.from("hello")]) {
      writeFileSync(bad, bytes);
      await assert.rejects(checkBackup(bad, app.database.admin), /damaged|not a HallTempo backup/);
    }
    const key = process.env.REALPASS_BACKUP_KEY;
    process.env.REALPASS_BACKUP_KEY = randomBytes(32).toString("base64");
    await assert.rejects(checkBackup(file, app.database.admin), /different REALPASS_BACKUP_KEY/);
    delete process.env.REALPASS_BACKUP_KEY;
    await assert.rejects(createBackup(app.database.admin, dir), /REALPASS_BACKUP_KEY is not set/);
    process.env.REALPASS_BACKUP_KEY = key;
  });

  test("a backup that fails leaves no half file behind", async () => {
    const before = (await listBackups(dir)).length;
    await assert.rejects(createBackup(app.database.app, dir, new Date(Date.now() + 5000)));
    assert.equal((await listBackups(dir)).length, before);
  });

  test("old backups go, the newest three always stay, other files are left alone", async () => {
    const at = (days) => join(dir, `realpass-${new Date(Date.now() - days * DAY).toISOString().slice(0, 19).replaceAll(":", "-")}.backup`);
    for (const d of [40, 50, 60, 70]) writeFileSync(at(d), "x");
    writeFileSync(join(dir, "notes.txt"), "mine");
    utimesSync(join(dir, "notes.txt"), 1, 1);
    const gone = await pruneBackups(dir, 35);
    assert.equal(gone.length, 2);
    assert.equal((await listBackups(dir)).length, 3);
    assert.equal(readFileSync(join(dir, "notes.txt"), "utf8"), "mine");
  });
});

describe("a student's records", () => {
  const ask = (route, cookie, body) => call(route, { cookie, body: { password: PASSWORD, ...body }, headers: { "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 250)}` } });

  test("only an administrator of that school, with their password, gets a copy", async () => {
    for (const cookie of [B.teacher, B.student]) assert.ok([401, 403].includes((await ask(r.exportStudent, cookie, { id: B.studentId })).status));
    assert.equal((await ask(r.exportStudent, B.admin, { id: B.studentId, password: "wrong-one-99" })).status, 403);
    assert.equal((await ask(r.exportStudent, A.admin, { id: B.studentId })).status, 404, "another school's student doesn't exist here");
    const ok = await ask(r.exportStudent, B.admin, { id: B.studentId });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.data.passes.length, 1);
    assert.equal(ok.data.data.account.email, B.email("student"));
    assert.ok(!/password_hash|token/.test(JSON.stringify(ok.data)));
    assert.ok(!JSON.stringify(ok.data).includes("AAA-1"));
    assert.equal((await one("SELECT count(*) AS n FROM access_events WHERE school_id = ? AND type = 'records.exported'", B.schoolId)).n, 1);
  });

  test("erasing needs the exact name, then removes them everywhere it says", async () => {
    assert.equal((await ask(r.eraseStudent, B.teacher, { id: B.studentId, confirmName: "Student BBB-1" })).status >= 401, true);
    assert.equal((await ask(r.eraseStudent, A.admin, { id: B.studentId, confirmName: "Student BBB-1" })).status, 404);
    assert.equal((await ask(r.eraseStudent, B.admin, { id: B.studentId, confirmName: "Student" })).status, 400);
    assert.equal(await count("students", B), 1);
    const done = await ask(r.eraseStudent, B.admin, { id: B.studentId, confirmName: "student bbb-1" });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.deepEqual([await count("students", B), await count("passes", B)], [0, 0]);
    assert.equal((await one("SELECT count(*) AS n FROM users WHERE email = ?", B.email("student"))).n, 0);
    assert.equal((await call(r.state, { method: "GET", cookie: B.student })).status, 401);
    const s = await state(B.admin);
    assert.ok(s.directory.students.length === 0 && s.state.passes.length === 0, "the running server forgot them too");
    assert.equal(await count("students", A), 1);
  });
});

describe("a school leaving", () => {
  test("its export is complete and has no passwords; deleting it leaves the others whole", async () => {
    const out = await exportSchool(app.database.admin, B.code);
    assert.equal(out.memberships.length, 2);
    const text = JSON.stringify(out);
    assert.ok(!text.includes("AAA-1") && !text.includes("scrypt") && !text.includes("password_hash") && !text.includes("token_hash"));
    await assert.rejects(deleteSchool(app.database.admin, B.code, "Wrong name"), /exact name/);
    await assert.rejects(deleteSchool(app.database.admin, "NO-SUCH-1", "Lincoln High School"), /No real school/);
    const before = await count("access_events", A);
    await deleteSchool(app.database.admin, B.code, `${B.code} High`);
    for (const { t } of await all("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'school_id'")) assert.equal(await count(t, B), 0, t);
    assert.equal(await count("access_events", A), before);
    await assert.rejects(run("DELETE FROM access_events"), /history/i, "history is protected again");
    assert.equal((await one("SELECT count(*) AS n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'D'")).n, 0);
    assert.equal((await call(r.state, { method: "GET", cookie: A.admin })).status, 200);
  });
});

describe("the log", () => {
  test("a database error is logged without the values in it", async () => {
    const { describeError } = await import("@/server/log");
    const e = await one("SELECT 'jordan@lincoln.org'::int").then(() => null, (x) => x);
    const dup = await run("INSERT INTO schools (id, code, name, is_demo, sim_mode, directory_json, created_at) SELECT id, code, name, is_demo, sim_mode, directory_json, created_at FROM schools LIMIT 1").then(() => null, (x) => x);
    for (const x of [e, dup]) {
      const line = JSON.stringify(describeError(x));
      assert.ok(x && x.code, "expected a database error");
      assert.ok(!line.includes("jordan") && !line.includes("AAA-1"), line);
    }
  });
});
