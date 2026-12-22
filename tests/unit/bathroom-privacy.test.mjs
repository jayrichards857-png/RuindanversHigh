// No student has a bathroom-visit history: not on a screen, not in the
// database, not in an export, not in the change history.
import assert from "node:assert/strict";
import { after, describe, mock, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 16, 10, 0) });
const app = await openApp();
after(app.cleanup);
const { routes: r, sql, getDb } = app;
const A = await newSchool(app, "PRV-1");
const B = await newSchool(app, "PRV-2");
A.monitor = await A.join(await A.invite({ email: "m@prv.test", role: "monitor", name: "Mo Nitor" }), "Mo Nitor");
const { runMaintenance } = await import("@/server/maintenance");
const { eraseOldBathroomVisits } = await import("@/server/bathroom-privacy");

const snap = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;
/** The student's pass that is not over yet. */
const current = async () => (await snap(A.admin)).state.passes.find((p) => p.studentId === A.studentId && ["pending", "active"].includes(p.status));
const cmd = (cookie, body) => call(r.command, { cookie, body });
async function later(ms) {
  mock.timers.setTime(Date.now() + ms);
  for (const [who, email] of [["admin", A.email("admin")], ["teacher", A.email("teacher")], ["student", A.email("student")], ["monitor", "m@prv.test"]]) A[who] = (await call(r.login, { body: { code: A.code, email, password: PASSWORD } })).cookie;
}
/** Everything the database says about one student, except who they are. */
const mentions = async (s = A) => {
  const out = [];
  for (const { t } of await sql.all("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'school_id' AND table_name NOT IN ('students', 'memberships', 'users', 'identities', 'invitations', 'access_events')")) for (const row of await sql.all(`SELECT to_jsonb(x)::text AS r FROM ${t} x WHERE school_id = ?`, s.schoolId)) if (row.r.includes(s.studentId) || row.r.includes(`Student ${s.code}`)) out.push(`${t}: ${row.r}`);
  return out;
};
/** A bathroom pass from request to return. */
async function visit(place = "b2-girls") {
  const x = await cmd(A.student, { type: "request-pass", destinationId: place, reason: "Restroom", note: "stomach ache", urgent: true });
  assert.equal(x.status, 200, JSON.stringify(x.data).slice(0, 200));
  let p = await current();
  if (p.status === "pending") await cmd(A.teacher, { type: "approve", passId: p.id });
  mock.timers.setTime(Date.now() + 3 * MIN);
  await cmd(A.student, { type: "return", passId: p.id });
  await cmd(A.teacher, { type: "verify", passId: p.id });
  p = (await snap(A.admin)).state.passes.find((y) => y.id === p.id);
  assert.equal(p.status, "returned");
  return p.id;
}

describe("a bathroom pass", () => {
  let id;
  const WHO = ["admin", "teacher", "monitor", "student"];
  const passFor = async (who) => (await snap(A[who])).state.passes.find((p) => p.id === id);

  test("while it is out, staff see whose it is: they are responsible for that student", async () => {
    await cmd(A.student, { type: "request-pass", destinationId: "b1-girls", reason: "Restroom", urgent: true });
    const p = await current();
    if (p.status === "pending") await cmd(A.teacher, { type: "approve", passId: p.id });
    for (const who of ["admin", "teacher", "monitor"]) assert.equal((await snap(A[who])).state.passes.find((x) => x.id === p.id).studentId, A.studentId, who);
    await cmd(A.student, { type: "return", passId: p.id });
    await cmd(A.teacher, { type: "verify", passId: p.id });
    id = await visit();
  });

  test("15 minutes after it ends, no screen says whose it was. The count for the day still works", async () => {
    await later(16 * MIN);
    for (const who of WHO.slice(0, 3)) {
      const s = await snap(A[who]);
      const p = s.state.passes.find((x) => x.id === id);
      if (p) assert.deepEqual([p.studentId, p.reason, p.note, p.destinationId], ["", "", undefined, "b2-girls"], who);
      const rest = JSON.stringify([s.state.activity, s.state.alerts, s.state.audit.filter((a) => /bathroom/i.test(JSON.stringify(a)))]);
      assert.ok(!rest.includes(A.studentId) && !rest.includes("Student PRV-1"), `${who}: ${rest.slice(0, 300)}`);
    }
    assert.equal((await passFor("student")).studentId, A.studentId, "their own phone still shows them today's");
  });

  test("a day after it ends the database has forgotten whose it was, too. Which bathroom, when and how long stay", async () => {
    assert.ok((await mentions()).length > 0);
    await later(24 * HOUR);
    await runMaintenance(getDb());
    assert.deepEqual(await mentions(), []);
    const p = await sql.one("SELECT * FROM passes WHERE school_id = ? AND id = ?", A.schoolId, id);
    assert.deepEqual([p.student_id, p.destination_id, p.data_json.studentId, p.data_json.reason, p.data_json.note], [null, "b2-girls", "", "", undefined]);
    assert.equal(p.data_json.endedAt - p.data_json.startedAt, 3 * MIN);
    for (const who of WHO) assert.ok(!JSON.stringify((await snap(A[who])).state.passes).includes("stomach"), who);
    assert.equal((await snap(A.student)).state.passes.length, 0, "a student sees no list of earlier visits");
    // The school still works with a pass that belongs to nobody.
    assert.equal((await cmd(A.admin, { type: "update-settings", patch: { classPassLimit: 4 } })).status, 200);
    assert.equal((await call(r.reports, { method: "GET", cookie: A.admin, url: "http://localhost:3000/api/x?days=7" })).status, 200);
  });

  test("other passes are kept as the school decided, and an exported student record has no bathroom visits", async () => {
    await cmd(A.student, { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true });
    const nurse = await current();
    await cmd(A.teacher, { type: "approve", passId: nurse.id });
    await cmd(A.student, { type: "return", passId: nurse.id });
    await cmd(A.teacher, { type: "verify", passId: nurse.id });
    const bath = await visit();
    const out = await call(r.exportStudent, { cookie: A.admin, body: { id: A.studentId, password: PASSWORD } });
    assert.equal(out.status, 200);
    const text = JSON.stringify(out.data);
    assert.ok(text.includes(nurse.id));
    assert.ok(!text.includes(bath) && !text.includes("b2-girls") && !text.includes("stomach"), "even one that is still in the database");
    await later(25 * HOUR);
    await runMaintenance(getDb());
    assert.equal((await sql.one("SELECT student_id FROM passes WHERE school_id = ? AND id = ?", A.schoolId, nurse.id)).student_id, A.studentId);
  });

  test("passes from before this rule are only counted, until whoever runs the server says to erase them", async () => {
    const pid = await visit();
    await sql.run("UPDATE passes SET from_before = true WHERE school_id = ? AND id = ?", A.schoolId, pid);
    await later(25 * HOUR);
    await runMaintenance(getDb());
    const who = async () => (await sql.one("SELECT student_id FROM passes WHERE school_id = ? AND id = ?", A.schoolId, pid)).student_id;
    assert.equal(await who(), A.studentId, "nothing is erased by itself");
    assert.equal((await snap(A.admin)).state.passes.find((p) => p.id === pid).studentId, "", "but no screen shows it");
    assert.equal(await eraseOldBathroomVisits(getDb(), A.schoolId, false), 1);
    assert.equal(await who(), A.studentId);
    assert.equal(await eraseOldBathroomVisits(getDb(), B.schoolId, true), 0);
    assert.equal(await eraseOldBathroomVisits(getDb(), A.schoolId, true), 1);
    assert.equal(await who(), null);
  });

  test("the change history never says which student went to which bathroom", async () => {
    await cmd(A.student, { type: "request-pass", destinationId: "b3-girls", reason: "Restroom", urgent: true });
    const p = await current();
    if (p.status === "pending") await cmd(A.teacher, { type: "approve", passId: p.id });
    await cmd(A.teacher, { type: "extend", passId: p.id, minutes: 2 });
    await cmd(A.teacher, { type: "end-pass", passId: p.id });
    const rows = await sql.all("SELECT data_json::text AS d FROM audit_events WHERE school_id = ?", A.schoolId);
    assert.ok(rows.some((x) => x.d.includes(p.id)));
    for (const x of rows) assert.ok(!(x.d.includes(p.id) && (x.d.includes(A.studentId) || x.d.includes("Student PRV-1") || x.d.includes("b3-girls"))), x.d);
  });
});
