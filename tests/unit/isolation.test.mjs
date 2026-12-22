// Schools stay separate even if the app's own code has a mistake. These tests
// skip the app and ask the database directly, as the app's database user, for
// every table that exists. A table added later is included automatically.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
after(app.cleanup);
const { routes: r, getDb, sql } = app;
const { inSchool, databaseProblems, connectionProblems } = await import("@/server/db");
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
const db = getDb();
// Tables that hold no school's records, with exactly the columns they may have. Everything else must be protected.
const SHARED_COLUMNS = {
  schema_migrations: ["applied_at", "id"],
  rate_limits: ["count", "expires_at", "key", "window_start"],
  job_runs: ["finished_at", "job", "note", "ok", "started_at"],
};
const SHARED = Object.keys(SHARED_COLUMNS);
const tables = (await sql.all("SELECT c.relname AS name, c.relrowsecurity AS protected FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')")).filter((t) => !SHARED.includes(t.name));
const keyOf = (t) => (t === "schools" ? "id" : "school_id");

before(async () => {
  // Something in as many of school B's tables as possible, through the real app.
  const cmd = (cookie, body) => call(r.command, { cookie, body });
  const now = Date.now();
  await cmd(B.student, { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true });
  await cmd(B.admin, { type: "chat-send", text: "hello" });
  await cmd(B.admin, { type: "publish-announcement", announcement: { title: "T", body: "x", audience: "staff", severity: "info", expiresAt: now + 86_400_000 } });
  await cmd(B.admin, { type: "add-exception", exception: { studentId: B.studentId, kind: "extended-time", extraMinutes: 5, reason: "x", effectiveFrom: 0 } });
  await cmd(B.admin, { type: "set-coverage", teacherId: B.teacherId, substitute: "Zed", reason: "x" });
  await cmd(B.admin, { type: "visit", key: "x" });
  const dev = (await call(r.devices, { cookie: B.admin, body: { name: "Door", facilityIds: ["b1-boys"] } })).data;
  await call(r.hardware, { headers: { authorization: `Bearer ${dev.token}` }, body: { facilityId: "b1-boys", events: [{ direction: "entry" }] } });
  await sql.run("INSERT INTO alerts (school_id, id, alert_key, type, status, created_at, updated_at, data_json) VALUES (?, 'AL-x', 'k', 't', 'open', 1, 1, '{}')", B.schoolId);
});

describe("the database keeps schools apart by itself", () => {
  test("every table that belongs to a school is protected", async () => {
    assert.ok(tables.length >= 22, `${tables.length} tables`);
    for (const t of tables) {
      assert.ok(t.protected, `${t.name} has no row-level security`);
      const cols = (await sql.all("SELECT column_name AS c, is_nullable AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ?", t.name)).map((x) => [x.c, x.n]);
      assert.deepEqual(cols.find(([c]) => c === keyOf(t.name)), [keyOf(t.name), "NO"], `${t.name} needs a school`);
    }
  });

  test("docs/database.md describes every table", () => {
    const doc = readFileSync(new URL("../../docs/database.md", import.meta.url), "utf8");
    assert.deepEqual([...tables.map((t) => t.name), ...SHARED].filter((t) => !doc.includes(`\`${t}\``)), []);
  });

  test("the few shared tables hold nothing about a school", async () => {
    for (const [name, columns] of Object.entries(SHARED_COLUMNS)) {
      const cols = (await sql.all("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? ORDER BY 1", name)).map((x) => x.c);
      assert.deepEqual(cols, columns, `${name} changed: does it hold school data now?`);
    }
  });

  test("links between records can only stay inside one school", async () => {
    const links = await sql.all(`SELECT conrelid::regclass::text AS from_table, confrelid::regclass::text AS to_table,
      (SELECT array_agg(attname::text) FROM pg_attribute WHERE attrelid = conrelid AND attnum = ANY (conkey)) AS cols FROM pg_constraint WHERE contype = 'f'`);
    assert.ok(links.length > 20);
    for (const l of links) assert.ok(l.cols.includes("school_id"), `${l.from_table} → ${l.to_table} (${l.cols})`);
    await assert.rejects(sql.run("UPDATE students SET teacher_id = ? WHERE school_id = ?", B.teacherId, A.schoolId), /foreign key/);
  });

  test("with school A chosen, a query that forgets the school sees nothing of school B", async () => {
    let withRows = 0;
    for (const { name } of tables) {
      const key = keyOf(name);
      const real = (await sql.one(`SELECT count(*) AS n FROM ${name} WHERE ${key} = ?`, B.schoolId)).n;
      withRows += real > 0 ? 1 : 0;
      const seen = await inSchool(db, A.schoolId, (t) => t.all(`SELECT DISTINCT ${key} AS school FROM ${name}`));
      assert.ok(seen.every((x) => x.school === A.schoolId), `${name}: ${JSON.stringify(seen)}`);
      assert.equal((await inSchool(db, A.schoolId, (t) => t.one(`SELECT count(*) AS n FROM ${name} WHERE ${key} = $1`, [B.schoolId]))).n, 0, name);
    }
    assert.ok(withRows >= 20, `only ${withRows} tables had rows to protect`);
  });

  test("with no school chosen, nothing is visible at all", async () => {
    for (const { name } of tables) assert.equal((await db.one(`SELECT count(*) AS n FROM ${name}`)).n, 0, name);
  });

  test("school B's rows cannot be changed, deleted or added to from school A", async () => {
    for (const { name } of tables) {
      const key = keyOf(name);
      const before = JSON.stringify(await sql.all(`SELECT * FROM ${name} WHERE ${key} = ? ORDER BY 1, 2`, B.schoolId));
      const attack = (text, params) => inSchool(db, A.schoolId, (t) => t.run(text, params)).catch((e) => (/permission denied|row-level security|violates/.test(e.message) ? 0 : Promise.reject(e)));
      assert.equal(await attack(`UPDATE ${name} SET ${key} = ${key} WHERE ${key} = $1`, [B.schoolId]), 0, `update ${name}`);
      assert.equal(await attack(`UPDATE ${name} SET ${key} = $1 WHERE ${key} = $2`, [B.schoolId, A.schoolId]), 0, `move into ${name}`);
      assert.equal(await attack(`DELETE FROM ${name} WHERE ${key} = $1`, [B.schoolId]), 0, `delete ${name}`);
      assert.equal(JSON.stringify(await sql.all(`SELECT * FROM ${name} WHERE ${key} = ? ORDER BY 1, 2`, B.schoolId)), before, name);
    }
    await assert.rejects(inSchool(db, A.schoolId, (t) => t.run("INSERT INTO chat_messages (school_id, id, at, author, data_json) VALUES ($1, 'x', 1, 'x', '{}')", [B.schoolId])), /row-level security/);
  });

  test("the choice of school ends with the transaction, so the next request on that connection starts clean", async () => {
    const { connect } = await import("@/server/db");
    const single = connect(process.env.DATABASE_URL, { max: 1 });
    try {
      await inSchool(single, A.schoolId, (t) => t.one("SELECT 1"));
      assert.equal((await single.one("SELECT count(*) AS n FROM students")).n, 0);
      await inSchool(single, A.schoolId, async () => { throw new Error("failed half way"); }).catch(() => {});
      assert.equal((await single.one("SELECT count(*) AS n FROM students")).n, 0);
    } finally {
      await single.close();
    }
  });

  test("a transaction for one school cannot be handed to code for another", async () => {
    await assert.rejects(inSchool(db, A.schoolId, (t) => inSchool(t, B.schoolId, async () => 1)), /cannot be used for another/);
  });
});

describe("the app's database user is limited", () => {
  const refused = (text) => assert.rejects(inSchool(db, A.schoolId, (t) => t.run(text)), /permission denied|must be owner/, text);
  test("it cannot delete history, change tables, switch protection off or read passwords of the server", async () => {
    await refused("DELETE FROM audit_events");
    await refused("UPDATE audit_events SET actor = 'x'");
    await refused("DELETE FROM access_events");
    await refused("DROP TABLE students");
    await refused("ALTER TABLE students DISABLE ROW LEVEL SECURITY");
    await refused("ALTER TABLE audit_events DISABLE TRIGGER ALL");
    await refused("CREATE TABLE mine (x int)");
    await refused("INSERT INTO schema_migrations VALUES ('x', 1)");
    await refused("SELECT * FROM pg_authid");
    await refused("DELETE FROM schools");
    await refused("UPDATE schools SET is_demo = true");
  });

  test("asking for old history to go never removes recent entries", async () => {
    const count = async () => (await sql.one("SELECT (SELECT count(*) FROM audit_events) + (SELECT count(*) FROM access_events) AS n")).n;
    const before = await count();
    await inSchool(db, A.schoolId, (t) => t.one("SELECT purge_history($1, $1)", [Date.now() + 1e12]));
    await inSchool(db, A.schoolId, (t) => t.one("SELECT clear_demo_history()"));
    assert.equal(await count(), before);
  });

  test("the server says so when it is connected with too much power, or the database is not set up", async () => {
    const { connect } = await import("@/server/db");
    assert.deepEqual(await databaseProblems(db), []);
    const owner = connect(app.database.admin, { max: 1 });
    assert.match((await databaseProblems(owner)).join(), /can read every school/);
    await owner.close();
  });

  test("the app knows the newest migration, so it notices a database that is behind", async () => {
    const [{ LATEST_MIGRATION }, { migrationIds }] = await Promise.all([import("@/server/db"), import("@/server/migrate")]);
    assert.equal(LATEST_MIGRATION, migrationIds().at(-1), "update LATEST_MIGRATION in src/server/db.ts");
  });

  test("in production, a database on another machine needs a checked, encrypted connection", () => {
    const check = (url) => connectionProblems(url, { NODE_ENV: "production" });
    assert.match(check("postgresql://a:b@db.example.com/x")[0], /verify-full/);
    assert.match(check("postgresql://a:b@db.example.com/x?sslmode=require")[0], /verify-full/);
    assert.deepEqual(check("postgresql://a:b@db.example.com/x?sslmode=verify-full"), []);
    assert.deepEqual(check("postgresql://a:b@db/x"), []);
    assert.match(check(undefined)[0], /not set/);
    assert.match(check("nonsense")[0], /not a valid address/);
  });
});

describe("schools never mix in memory", () => {
  test("120 overlapping requests for two schools each see only their own", async () => {
    const jobs = Array.from({ length: 120 }, async (_, i) => {
      const [mine, other] = i % 2 ? [A, B] : [B, A];
      await new Promise((ok) => setTimeout(ok, Math.random() * 40));
      const cookie = mine[["admin", "teacher", "student"][i % 3]];
      const res = i % 4 ? await call(r.state, { method: "GET", cookie }) : await call(r.command, { cookie: mine.admin, body: { type: "chat-send", text: `note ${i}` } });
      const text = JSON.stringify(res.data);
      assert.equal(res.status, 200, text);
      assert.ok(text.includes(mine.schoolId) && !text.includes(other.schoolId) && !text.includes(other.code), `request ${i}`);
    });
    await Promise.all(jobs);
  });

  test("code that would wait in the middle of a calculation is refused", async () => {
    const { compute, withSchool } = await import("@/server/schools");
    const { readSession } = await import("@/server/auth");
    const { TEMPLATE_DIRECTORY } = await import("@/lib/school");
    assert.throws(() => compute(TEMPLATE_DIRECTORY, {}, null, async () => 1), /must not wait/);
    const session = await readSession(db, /rp_session=([^;]+)/.exec(A.admin)[1]);
    await assert.rejects(withSchool(db, session, async ({ world }) => ({ world })), /must not wait/);
  });
});
