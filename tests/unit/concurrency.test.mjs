// Several real server processes sharing one database file at the same time.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
const S = await newSchool(app, "RAC-1");
after(app.cleanup);
const one = (sql, ...a) => app.getDb().prepare(sql).get(...a);
const here = (f) => fileURLToPath(new URL(f, import.meta.url));

/** Runs the same job in `n` processes at once and returns each one's results. */
async function together(n, job) {
  const startAt = Date.now() + 1500;
  return Promise.all(
    Array.from({ length: n }, (_, worker) =>
      new Promise((ok, bad) => {
        const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", here("./register.mjs"), here("./worker.mjs"), JSON.stringify({ path: app.path, startAt, worker, ...job })]);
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
    assert.equal(one("SELECT count(*) AS n FROM announcements WHERE school_id = ?", S.schoolId).n, 100, "announcements kept");
    assert.equal(one("SELECT count(*) AS n FROM audit_events WHERE school_id = ? AND action = 'announcement.published'", S.schoolId).n, 100, "history entries kept");
  });

  test("password guesses are counted across servers", async () => {
    const results = (await together(4, { kind: "calls", route: "login", count: 10, body: { code: S.code, email: S.email("teacher"), password: "wrong-#" } })).flat();
    const checked = results.filter((x) => x === 401).length;
    assert.ok(checked <= 8, `${checked} of 40 guesses were checked`);
  });

  test("a one-time invitation works exactly once", async () => {
    const token = await S.invite({ email: "once@rac-1.test", role: "student", name: "Only Once", grade: 9, teacherId: S.teacherId });
    const results = (await together(5, { kind: "calls", route: "accept", count: 1, body: { token, name: "Only Once", password: PASSWORD } })).flat();
    assert.equal(results.filter((x) => x === 200).length, 1, `statuses: ${results}`);
    assert.equal(one("SELECT count(*) AS n FROM users WHERE email = 'once@rac-1.test'").n, 1);
  });

  test("5 servers starting on a new database at once all start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "realpass-first-"));
    try {
      const results = (await together(5, { kind: "first-start", path: join(dir, "new.db") })).flat();
      assert.deepEqual(results, Array(5).fill("ok"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("saving safely", () => {
  test("a save based on old data is refused", async () => {
    const { loadWorld, saveWorld } = await import("@/server/repo");
    const { world, rev } = loadWorld(app.getDb(), S.schoolId);
    const set = (v) => ({ ...world, state: { ...world.state, settings: { ...world.state.settings, lingerMinutes: v } } });
    saveWorld(app.getDb(), S.schoolId, world, set(7), rev);
    assert.throws(() => saveWorld(app.getDb(), S.schoolId, world, set(9), rev));
    assert.equal(JSON.parse(one("SELECT settings_json AS j FROM school_settings WHERE school_id = ?", S.schoolId).j).lingerMinutes, 7);
  });

  test("a demo reset never reuses a revision number another server may remember", async () => {
    const { resetDemoSchool, seedDemoSchools } = await import("@/server/schools");
    const db = app.getDb();
    seedDemoSchools(db);
    const { id } = one("SELECT id FROM schools WHERE code = 'RPS-DEMO-1042'");
    const rev = () => one("SELECT rev FROM school_runtime WHERE school_id = ?", id).rev;
    const before = rev();
    resetDemoSchool(db, id);
    assert.ok(rev() > before, `revision went from ${before} to ${rev()}`);
  });

  test("a request that fails half way leaves nothing behind", async () => {
    const { withSchool } = await import("@/server/schools");
    const { readSession } = await import("@/server/auth");
    const db = app.getDb();
    const session = readSession(db, /rp_session=([^;]+)/.exec(S.admin)[1]);
    const count = () => one("SELECT count(*) AS n FROM chat_messages WHERE school_id = ?", S.schoolId).n;
    const before = count();
    // The records save, then the last write of the request fails.
    db.exec("CREATE TRIGGER test_fail BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'disk problem'); END");
    assert.throws(() => withSchool(db, session, ({ world }) => ({ world: { ...world, state: { ...world.state, chat: [...world.state.chat, { id: "ghost", at: Date.now(), author: "x", authorRole: "x", text: "ghost" }] } } })), /disk problem/);
    db.exec("DROP TRIGGER test_fail");
    assert.equal(count(), before);
    // Another server saves next, so the revision this server tried to use now exists.
    db.prepare("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = ?").run(S.schoolId);
    const snap = (await call(app.routes.state, { method: "GET", cookie: S.admin })).data.snapshot;
    assert.ok(!snap.state.chat.some((m) => m.id === "ghost"), "a change that was never saved is still shown");
  });
});
