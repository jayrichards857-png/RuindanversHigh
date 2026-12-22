// What each role may do and receive. Hall monitors are the newest role, so
// they are tried against every command and every administrator page.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
after(app.cleanup);
const { routes: r, sql, getDb } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
A.monitor = await A.join(await A.invite({ email: "monitor@aaa-1.test", role: "monitor", name: "Mo Nitor" }), "Mo Nitor");
// A second class at A, with its own student.
A.teacher2 = await A.join(await A.invite({ email: "t2@aaa-1.test", role: "teacher", name: "Tee Two", title: "Mr.", subject: "Art", room: "Room 9", floor: 2 }), "Tee Two");
const teacher2 = (await sql.one("SELECT id FROM teachers WHERE school_id = ? AND name = 'Tee Two'", A.schoolId)).id;
A.student2 = await A.join(await A.invite({ email: "s2@aaa-1.test", role: "student", name: "Stu Two", grade: 9, teacherId: teacher2 }), "Stu Two");
const student2 = (await sql.one("SELECT id FROM students WHERE school_id = ? AND last_name = 'Two'", A.schoolId)).id;

const snap = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;
const cmd = (cookie, body) => call(r.command, { cookie, body });
const { COMMAND_ROLES } = await import("@/lib/commands");

// Both students go to the nurse with something private in the note; student 2 has an accommodation.
const SECRET = "private-medical-detail";
for (const c of [A.student, A.student2]) assert.equal((await cmd(c, { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", note: SECRET, urgent: true })).status, 200);
assert.equal((await cmd(A.admin, { type: "add-exception", exception: { studentId: student2, kind: "accommodation", extraMinutes: 5, reason: `${SECRET} PLAN-504`, effectiveFrom: 0 } })).status, 200);
await cmd(A.admin, { type: "chat-send", text: `staff only ${SECRET}` });
const passOf = async (id) => (await snap(A.admin)).state.passes.find((p) => p.studentId === id);
const [pass1, pass2] = [await passOf(A.studentId), await passOf(student2)];

describe("hall monitors", () => {
  test("see who is out and where to, and nothing private", async () => {
    const s = await snap(A.monitor);
    assert.equal(s.session.role, "monitor");
    assert.deepEqual(s.state.passes.map((p) => p.id).sort(), [pass1.id, pass2.id].sort());
    assert.ok(!JSON.stringify(s).includes(SECRET));
    assert.deepEqual([s.state.audit, s.state.exceptions, s.state.chat, s.state.activity, s.state.coverage, s.state.alerts], [[], [], [], [], [], []]);
    assert.equal(s.sim.zones, null);
    assert.equal(s.state.settings.signIn, undefined);
    for (const p of s.state.passes) assert.deepEqual(Object.keys(p).filter((k) => p[k] !== undefined && p[k] !== "").sort(), ["destinationId", "id", "limitMin", "requestedAt", "startedAt", "status", "studentId", "teacherId"]);
  });

  test("can send none of the commands of other roles", async () => {
    const body = { passId: pass1.id, alertId: "AL-1", destinationId: "nurse", reason: "x", note: "x", question: "x", answer: "x", minutes: 5, patch: {}, id: "x", teacherId: A.teacherId, substitute: "Zed", text: "x", facilityId: "b1-boys", observed: 1, drill: true, op: "resolve", assignee: "x", reviewAt: 1,
      announcement: { title: "T", body: "x", audience: "staff", severity: "info", expiresAt: 1 }, exception: { studentId: A.studentId, kind: "auto-approve", reason: "x", effectiveFrom: 0 } };
    const denied = Object.keys(COMMAND_ROLES).filter((k) => !COMMAND_ROLES[k].includes("monitor"));
    assert.ok(denied.length >= 20);
    const before = JSON.stringify((await snap(A.admin)).state.passes);
    for (const type of denied) assert.equal((await cmd(A.monitor, { type, ...body })).status, 403, type);
    // Allowed to exist for demo schools, but not to change a real school's rules.
    for (const patch of [{ classPassLimit: 9 }, { permissions: {} }, { signIn: { idleMinutes: {}, twoStep: "off" } }, { simulationPaused: true }, {}]) assert.equal((await cmd(A.monitor, { type: "update-settings", patch })).status, 403, JSON.stringify(patch));
    assert.equal(JSON.stringify((await snap(A.admin)).state.passes), before);
  });

  test("cannot open anything meant for administrators", async () => {
    for (const [name, method] of [["members", "GET"], ["invite", "GET"], ["devices", "GET"], ["access", "GET"], ["invite", "POST"], ["revokeInvite", "POST"], ["removeMember", "POST"], ["devices", "POST"], ["revokeDevice", "POST"], ["help", "POST"], ["exportStudent", "POST"], ["eraseStudent", "POST"], ["switchRole", "POST"]]) {
      const body = method === "POST" ? { id: A.studentId, confirmName: "Student AAA-1", password: PASSWORD, action: "reset-link", email: "x@y.zz", role: "admin", name: "Me Too", facilityIds: ["b1-boys"] } : undefined;
      assert.equal((await call(r[name], { method, cookie: A.monitor, body })).status, 403, `${method} ${name}`);
    }
  });

  test("a report reaches administrators only, names who sent it, and shows its progress without the office's notes", async () => {
    const send = (c, more) => cmd(c, { type: "report", kind: "crowd", placeId: "stairs-2", note: "About ten students by the stairs", ...more });
    assert.equal((await send(A.monitor)).status, 200);
    for (const c of [A.student, A.teacher, A.admin]) assert.equal((await send(c)).status, 403);
    const a = (await snap(A.admin)).state.alerts.find((x) => x.type === "staff-report");
    assert.deepEqual([a.title, a.detail, a.severity, a.source, a.history[0].by], ["A group is gathering: Second-floor stairs", "About ten students by the stairs", "warning", "staff", "Mo Nitor"]);
    for (const c of [A.teacher, A.student, B.admin]) assert.ok(!JSON.stringify((await snap(c)).state.alerts).includes("staff-report"));
    await cmd(A.admin, { type: "alert", alertId: a.id, op: "resolve", note: SECRET });
    const mine = await snap(A.monitor);
    assert.equal(mine.state.alerts[0].status, "resolved");
    assert.ok(!JSON.stringify(mine).includes(SECRET));
    // Another monitor doesn't see it.
    const other = await A.join(await A.invite({ email: "m2@aaa-1.test", role: "monitor", name: "Mon Two" }), "Mon Two");
    assert.equal((await snap(other)).state.alerts.length, 0);
  });

  test("a report can only be about a real place and a pass they can see", async () => {
    const send = (more) => cmd(A.monitor, { type: "report", kind: "pass", placeId: "nurse", ...more }).then((x) => x.status);
    assert.equal(await send({ passId: pass1.id }), 200);
    assert.deepEqual([await send({ passId: "P-0" }), await send({ placeId: "teachers-lounge" }), await send({ kind: "other" }), await send({ kind: "suspend" }), await send({ note: "x".repeat(301) })], [404, 404, 400, 400, 400]);
    // Passes that ended a while ago are gone for them, also by guessing the number.
    await cmd(A.student, { type: "return", passId: pass1.id });
    assert.ok((await snap(A.monitor)).state.passes.some((p) => p.id === pass1.id), "just ended: a pass check can still explain it");
    await sql.run("UPDATE passes SET data_json = jsonb_set(data_json, '{endedAt}', to_jsonb((data_json->>'endedAt')::numeric - 1000000)) WHERE school_id = ? AND id = ?", A.schoolId, pass1.id);
    await sql.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = ?", A.schoolId);
    const later = await snap(A.monitor);
    assert.ok(!later.state.passes.some((p) => p.id === pass1.id));
    assert.ok(!later.directory.students.some((s) => s.id === A.studentId), "nor the student's name");
    assert.equal(await send({ passId: pass1.id }), 404);
  });
});

describe("teachers", () => {
  test("see everything about their own class, and of other classes only who is out", async () => {
    const s = await snap(A.teacher2);
    const mine = s.state.passes.find((p) => p.id === pass2.id);
    assert.equal(mine.note, SECRET);
    const t1 = await snap(A.teacher);
    const other = t1.state.passes.find((p) => p.id === pass2.id);
    assert.deepEqual([other.reason, other.note, other.accommodation, other.urgent, other.policySource], ["", undefined, undefined, undefined, undefined]);
    assert.ok(!JSON.stringify(s.state.passes).includes(pass1.id), "a pass from another class that is over is not sent");
    assert.ok(t1.state.activity.every((e) => e.passId === pass1.id), "nothing from the activity log about other classes");
    assert.ok(!JSON.stringify(t1).includes("PLAN-504"), "another class's accommodation");
    assert.ok(JSON.stringify(s).includes("PLAN-504"), "their own student's accommodation");
    assert.equal(t1.state.settings.signIn, undefined);
  });
});

describe("students", () => {
  test("get only their own class's limit and no sign-in rules", async () => {
    await cmd(A.admin, { type: "update-settings", patch: { classLimits: { [A.teacherId]: 2, [teacher2]: 4 }, signIn: { idleMinutes: { student: 60, teacher: 60, admin: 60 }, twoStep: "off" } }, reason: "x" });
    const s = await snap(A.student2);
    assert.deepEqual([s.state.settings.classLimits, s.state.settings.signIn], [{ [teacher2]: 4 }, undefined]);
    assert.ok(!JSON.stringify(s).includes("Student AAA-1"));
  });

  test("sign-in rules saved before hall monitors existed keep working", async () => {
    assert.equal((await cmd(A.admin, { type: "update-settings", patch: { classPassLimit: 3 }, reason: "x" })).status, 200);
    assert.equal((await snap(A.monitor)).session.idleMinutes, 240);
  });
});

test("a demo school from before hall monitors existed gets one", async () => {
  const { seedDemoSchools } = await import("@/server/schools");
  await seedDemoSchools(getDb());
  await sql.run("DELETE FROM users WHERE id LIKE 'demo_%_monitor'");
  const enter = await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "monitor" } });
  assert.equal(enter.status, 200, JSON.stringify(enter.data));
  assert.equal((await snap(enter.cookie)).directory.personas.monitor.name, "Mr. Walter Quill");
});
