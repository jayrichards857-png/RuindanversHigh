// The one-time move from the old SQLite file (scripts/import-sqlite.ts).
import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { call, newDatabase, openApp } from "./helpers.mjs";

const app = await openApp();
const target = await newDatabase();
after(async () => {
  await app.cleanup();
  await target.drop();
});

test("real schools move over; a person at two schools gets two accounts with the same password", async () => {
  // Make two schools the current way, then write them out in the old shape.
  const { createRealSchool } = await import("@/server/schools");
  for (const code of ["OLD-1", "OLD-2"]) await createRealSchool(app.getDb(), { name: `${code} High`, code, timezone: "UTC", adminEmail: `first@${code}.test` });
  const old = new DatabaseSync(":memory:");
  const text = (v) => (v === null ? null : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? Number(v) : v);
  const table = (name, rows) => {
    const cols = Object.keys(rows[0]);
    old.exec(`CREATE TABLE ${name} (${cols.join(", ")})`);
    const ins = old.prepare(`INSERT INTO ${name} VALUES (${cols.map(() => "?").join(", ")})`);
    for (const r of rows) ins.run(...cols.map((c) => text(r[c])));
  };
  const { all } = app.sql;
  const schools = await all("SELECT * FROM schools ORDER BY code");
  table("schools", [...schools, { ...schools[0], id: "demo", code: "RPS-DEMO-1", is_demo: true }]);
  for (const t of ["destinations", "school_settings", "school_runtime"]) table(t, await all(`SELECT * FROM ${t}`));
  const salt = Buffer.from("0123456789abcdef");
  const weak = `scrypt$16384$8$1$${salt.toString("base64")}$${scryptSync("old-password-7", salt, 64, { N: 16384, r: 8, p: 1 }).toString("base64")}`;
  table("users", [{ id: "u1", email: "Both@Old.test", name: "At Both", password_hash: weak, is_demo: 0, created_at: 1 }]);
  table("memberships", schools.map((s, i) => ({ id: `m${i}`, school_id: s.id, user_id: "u1", role: "admin", student_id: null, teacher_id: null, status: "active", created_at: 1 })));
  const entry = { id: "AU-1", at: Date.now(), actor: "At Both", action: "policy.changed", target: "x", actorId: "u1" };
  table("audit_events", [{ school_id: schools[0].id, id: entry.id, at: entry.at, actor: entry.actor, action: entry.action, target: entry.target, data_json: entry }]);

  const { importSqlite } = await import("../../scripts/import-sqlite.ts");
  const counts = await importSqlite(old, target.admin);
  assert.equal(counts.schools, 2, "demo schools are not copied");
  assert.equal(counts.users, 2);

  // The app now uses the new database, as after a restart.
  process.env.DATABASE_URL = target.app;
  globalThis.__realpassCache?.clear();
  for (const code of ["OLD-1", "OLD-2"]) {
    const ok = await call(app.routes.login, { body: { code, email: "both@old.test", password: "old-password-7" } });
    assert.equal(ok.status, 200, `${code}: ${JSON.stringify(ok.data)}`);
    const snap = (await call(app.routes.state, { method: "GET", cookie: ok.cookie })).data.snapshot;
    assert.equal(snap.session.schoolCode, code);
    if (code === "OLD-1") assert.ok(snap.state.audit.some((e) => e.id === "AU-1"));
  }
  const { connect } = await import("@/server/db");
  const owner = connect(target.admin, { max: 1 });
  const hashes = await owner.all("SELECT password_hash FROM users");
  await owner.close();
  assert.ok(hashes.every((h) => h.password_hash.startsWith("scrypt$32768$8$3$")), "old, weaker password hashes are replaced at the next sign-in");
  await assert.rejects(importSqlite(old, target.admin), /duplicate key/, "running it twice changes nothing");
});
