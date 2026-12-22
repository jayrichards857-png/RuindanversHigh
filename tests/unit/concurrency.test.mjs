// Several real server processes sharing one database at the same time.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { PASSWORD, call, newDatabase, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
const S = await newSchool(app, "RAC-1");
after(app.cleanup);
const { one, run } = app.sql;
const here = (f) => fileURLToPath(new URL(f, import.meta.url));

/** Runs the same job in `n` processes at once and returns each one's results. */
async function together(n, job) {
  const startAt = Date.now() + 1500;
  return Promise.all(
    Array.from({ length: n }, (_, worker) =>
      new Promise((ok, bad) => {
        const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", here("./register.mjs"), here("./worker.mjs"), JSON.stringify({ database: app.database, startAt, worker, ...job })]);
        let text = "";
        p.stdout.on("data", (d) => (text += d));
        p.stderr.on("data", (d) => (text += d));
        p.on("close", () => {
          const line = text.split("\n").find((l) => l.startsWith("RESULT "));
          return line ? ok(JSON.parse(line.slice(7))) : bad(new Error(text));
        });
      }),
    ),
  );
}

describe("several servers on one database", () => {
  test("no change is lost when 4 servers save to the same school at once", async () => {
    const results = (await together(4, { kind: "calls", route: "command", cookie: S.admin, count: 25, body: { type: "publish-announcement", announcement: { title: "Notice #", body: "x", audience: "staff", severity: "info", expiresAt: Date.now() + 86_400_000 } } })).flat();
    assert.deepEqual([...new Set(results)], [200], `statuses: ${results}`);
    assert.equal((await one("SELECT count(*) AS n FROM announcements WHERE school_id = ?", S.schoolId)).n, 100, "announcements kept");
    assert.equal((await one("SELECT count(*) AS n FROM audit_events WHERE school_id = ? AND action = 'announcement.published'", S.schoolId)).n, 100, "history entries kept");
  });

  test("password guesses are counted across servers", async () => {
    const results = (await together(4, { kind: "calls", route: "login", count: 10, body: { code: S.code, email: S.email("teacher"), password: "wrong-#" } })).flat();
    const checked = results.filter((x) => x === 401).length;
    assert.equal(checked, 8, `${checked} of 40 guesses were checked`);
  });

  test("a one-time invitation works exactly once", async () => {
    const token = await S.invite({ email: "once@rac-1.test", role: "student", name: "Only Once", grade: 9, teacherId: S.teacherId });
    const results = (await together(5, { kind: "calls", route: "accept", count: 1, body: { token, name: "Only Once", password: PASSWORD } })).flat();
    assert.equal(results.filter((x) => x === 200).length, 1, `statuses: ${results}`);
    assert.equal((await one("SELECT count(*) AS n FROM users WHERE email = 'once@rac-1.test'")).n, 1);
    assert.equal((await one("SELECT count(*) AS n FROM students WHERE last_name = 'Once'")).n, 1);
  });

  test("5 servers preparing the same new database at once all succeed", async () => {
    const database = await newDatabase({ migrated: false });
    try {
      assert.deepEqual((await together(5, { kind: "first-start", database })).flat(), Array(5).fill("ok"));
    } finally {
      await database.drop();
    }
  });
});

describe("saving safely", () => {
  const load = async () => {
    const { loadWorld, saveWorld } = await import("@/server/repo");
    const { inSchool } = await import("@/server/db");
    return { saveWorld, inS: (fn) => inSchool(app.getDb(), S.schoolId, fn), ...(await inSchool(app.getDb(), S.schoolId, (t) => loadWorld(t, S.schoolId))) };
  };

  test("a save based on old data is refused", async () => {
    const { world, rev, saveWorld, inS } = await load();
    const set = (v) => ({ ...world, state: { ...world.state, settings: { ...world.state.settings, lingerMinutes: v } } });
    await inS((t) => saveWorld(t, S.schoolId, world, set(7), rev));
    await assert.rejects(inS((t) => saveWorld(t, S.schoolId, world, set(9), rev)), /changed while/);
    assert.equal((await one("SELECT settings_json AS j FROM school_settings WHERE school_id = ?", S.schoolId)).j.lingerMinutes, 7);
  });

  test("a demo reset never reuses a revision number another server may remember", async () => {
    const { resetDemoSchool, seedDemoSchools } = await import("@/server/schools");
    const db = app.getDb();
    await seedDemoSchools(db);
    const { id } = await one("SELECT id FROM schools WHERE code = 'RPS-DEMO-1042'");
    const rev = async () => (await one("SELECT rev FROM school_runtime WHERE school_id = ?", id)).rev;
    const before = await rev();
    await resetDemoSchool(db, id);
    assert.ok((await rev()) > before, `revision went from ${before} to ${await rev()}`);
  });

  test("a request that fails half way leaves nothing behind", async () => {
    const { withSchool } = await import("@/server/schools");
    const { readSession } = await import("@/server/auth");
    const db = app.getDb();
    const session = await readSession(db, /rp_session=([^;]+)/.exec(S.admin)[1]);
    const count = async () => (await one("SELECT count(*) AS n FROM chat_messages WHERE school_id = ?", S.schoolId)).n;
    const before = await count();
    // The records save, then the last write of the request fails.
    await run("CREATE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''disk problem''; END'");
    await run("CREATE TRIGGER test_fail BEFORE INSERT OR UPDATE ON user_state FOR EACH ROW EXECUTE FUNCTION test_fail()");
    const ghost = ({ world }) => ({ world: { ...world, state: { ...world.state, visited: ["ghost"], chat: [...world.state.chat, { id: "ghost", at: Date.now(), author: "x", authorRole: "x", text: "ghost" }] } } });
    await assert.rejects(withSchool(db, session, ghost), /disk problem/);
    await run("DROP TRIGGER test_fail ON user_state");
    assert.equal(await count(), before);
    // Another server saves next, so the revision this server tried to use now exists.
    await run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = ?", S.schoolId);
    const snap = (await call(app.routes.state, { method: "GET", cookie: S.admin })).data.snapshot;
    assert.ok(!snap.state.chat.some((m) => m.id === "ghost"), "a change that was never saved is still shown");
  });

  test("a quiet real school is not rewritten on every refresh", async () => {
    const rev = async () => (await one("SELECT rev FROM school_runtime WHERE school_id = ?", S.schoolId)).rev;
    await call(app.routes.state, { method: "GET", cookie: S.admin });
    const before = await rev();
    for (let i = 0; i < 5; i++) await call(app.routes.state, { method: "GET", cookie: S.admin });
    assert.equal(await rev(), before);
  });
});

describe("screens refreshing", () => {
  const { routes, sql, getDb } = app;
  const refresh = (cookie, have) => call(routes.state, { method: "GET", cookie, headers: have ? { "x-realpass-have": have } : {} });

  test("a refresh doesn't wait while someone else is changing the school", async () => {
    const s = await newSchool(app, "RFR-1");
    await refresh(s.admin);
    const { inSchool, lockSchool } = await import("@/server/db");
    let release;
    const held = new Promise((ok) => (release = ok));
    const holding = inSchool(getDb(), s.schoolId, async (t) => {
      await lockSchool(t);
      await held;
    });
    const from = Date.now();
    const seen = await Promise.all([s.admin, s.teacher, s.student].map((c) => refresh(c)));
    const took = Date.now() - from;
    release();
    await holding;
    assert.deepEqual(seen.map((x) => x.status), [200, 200, 200]);
    assert.ok(took < 1000, `${took} ms`);
    assert.deepEqual(seen.map((x) => x.data.snapshot.session.role), ["admin", "teacher", "student"], "each person gets their own view");
    assert.deepEqual(seen.map((x) => x.data.snapshot.directory.personas.teacherId !== "" || x.data.snapshot.session.role !== "teacher"), [true, true, true]);
  });

  test("a change is in the very next refresh, for everyone, also when another server made it", async () => {
    const s = await newSchool(app, "RFR-2");
    await refresh(s.teacher);
    await call(routes.command, { cookie: s.admin, body: { type: "chat-send", text: "from this server" } });
    assert.ok(JSON.stringify((await refresh(s.teacher)).data).includes("from this server"));
    // Another server: the database moves on without this one knowing.
    const m = (await sql.one("SELECT data_json FROM chat_messages WHERE school_id = ?", s.schoolId)).data_json;
    await sql.run("UPDATE chat_messages SET data_json = ? WHERE school_id = ?", JSON.stringify({ ...m, text: "from another server" }), s.schoolId);
    await sql.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = ?", s.schoolId);
    assert.ok(JSON.stringify((await refresh(s.teacher)).data).includes("from another server"));
    await sql.run("UPDATE students SET first_name = 'Renamed' WHERE school_id = ?", s.schoolId);
    await sql.run("UPDATE schools SET roster_rev = roster_rev + 1 WHERE id = ?", s.schoolId);
    assert.ok(JSON.stringify((await refresh(s.teacher)).data).includes("Renamed"));
  });

  test("when nothing changed only the time goes back, and never to someone with another view", async () => {
    const s = await newSchool(app, "RFR-3");
    const first = await refresh(s.teacher);
    const again = await refresh(s.teacher, first.data.version);
    assert.deepEqual([Object.keys(again.data).sort(), again.data.unchanged], [["serverNow", "unchanged"], true]);
    assert.ok((await refresh(s.admin, first.data.version)).data.snapshot, "an administrator with a teacher's version gets the full view");
    await call(routes.command, { cookie: s.student, body: { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true } });
    const changed = await refresh(s.teacher, first.data.version);
    assert.equal(changed.data.snapshot.state.passes.length, 1);
    assert.equal((await refresh(s.teacher, changed.data.version)).data.unchanged, true);
  });

  test("someone who was removed or signed out gets nothing more", async () => {
    const s = await newSchool(app, "RFR-4");
    const { version } = (await refresh(s.teacher)).data;
    await sql.run("UPDATE memberships SET status = 'removed' WHERE school_id = ? AND role = 'teacher'", s.schoolId);
    assert.equal((await refresh(s.teacher, version)).status, 401);
  });
});
