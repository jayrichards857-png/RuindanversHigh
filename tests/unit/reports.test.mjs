// The Reports page of a real school: its own passes, counted per day, and
// nobody's name. Also the setup list, places' locations and crash reports.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
after(app.cleanup);
const { routes: r, sql } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
const demo = (await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "admin" } })).cookie;

const DAY = 86_400_000;
const MIN = 60_000;
const today = Math.floor(Date.now() / DAY) * DAY; // both schools are on UTC
let n = 0;
/** A finished (or still open) pass, put straight into the database, because nobody can request one yesterday. */
const pass = (school, start, minutes, { dest = "nurse", limitMin = 10 } = {}) => {
  const id = `old-${++n}`;
  const data = { id, studentId: school.studentId, teacherId: school.teacherId, destinationId: dest, reason: "private words", requestedAt: start, startedAt: start, endedAt: minutes === null ? undefined : start + minutes * MIN, limitMin, status: minutes === null ? "active" : "returned" };
  return sql.run("INSERT INTO passes (school_id, id, student_id, teacher_id, destination_id, status, requested_at, updated_at, data_json) VALUES (?,?,?,?,?,?,?,?,?)", school.schoolId, id, school.studentId, school.teacherId, dest, data.status, start, start, JSON.stringify(data));
};
const report = (cookie, days = 20) => call(r.reports, { method: "GET", cookie, url: `http://localhost:3000/api/reports?days=${days}` });

describe("reports", () => {
  test("a new school has no numbers, not made-up ones", async () => {
    const x = await report(A.admin);
    assert.equal(x.status, 200, JSON.stringify(x.data));
    assert.deepEqual(x.data.days, []);
    assert.ok(x.data.blocks.length > 3);
  });

  test("counts what happened, per day, without today and without other schools", async () => {
    await pass(A, today - 3 * DAY + 10 * 60 * MIN, 5);
    await pass(A, today - 3 * DAY + 11 * 60 * MIN, 12, { dest: "b1-boys" }); // over its limit
    await pass(A, today - 1 * DAY + 10 * 60 * MIN, 60); // far over
    await pass(A, today + MIN, 2); // today: not finished
    await pass(B, today - 2 * DAY + 10 * 60 * MIN, 5);
    const { days, blocks } = (await report(A.admin)).data;
    assert.deepEqual(days.map((d) => [(today - d.date) / DAY, d.passes, d.overdue, d.unresolved]), [[3, 2, 1, 0], [1, 1, 1, 1]]);
    assert.deepEqual([days[0].passesByKind.nurse, days[0].passesByKind.bathroom], [1, 1]);
    assert.deepEqual(days[0].durations, [{ kind: "nurse", dest: "nurse", minutes: 5 }, { kind: "bathroom", dest: "b1-boys", minutes: 12 }]);
    assert.equal(days[0].passesByBlock.length, blocks.length);
    assert.deepEqual((await report(A.admin, 1)).data.days.map((d) => (today - d.date) / DAY), [1], "the last day only");
    assert.equal((await report(B.admin)).data.days.length, 1);
  });

  test("never names a student or says why they went", async () => {
    const text = JSON.stringify((await report(A.admin)).data);
    for (const secret of [A.studentId, A.teacherId, "private words", "Student AAA"]) assert.ok(!text.includes(secret), secret);
  });

  test("is for administrators of real schools", async () => {
    assert.equal((await report(undefined)).status, 401);
    assert.equal((await report(A.teacher)).status, 403);
    assert.equal((await report(A.student)).status, 403);
    assert.ok([403, 404, 409].includes((await report(demo)).status), "a demo school has its own made-up history");
    for (const days of [0, 121, "x", "1.5"]) assert.equal((await report(A.admin, days)).status, 400, String(days));
  });
});

const update = (cookie, patch) => call(r.command, { cookie, body: { type: "update-settings", patch } });
const state = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;

describe("setting up a school", () => {
  test("only an administrator ticks the setup list; it is recorded, and nobody else gets it", async () => {
    assert.equal((await update(A.admin, { setupDone: ["school", "places"] })).status, 200);
    assert.equal((await update(A.teacher, { setupDone: [] })).status, 403);
    assert.equal((await update(A.admin, { setupDone: ["everything"] })).status, 400);
    assert.equal((await update(A.admin, { setupDone: "hidden" })).status, 400);
    assert.deepEqual((await state(A.admin)).state.settings.setupDone, ["school", "places"]);
    assert.equal((await state(A.student)).state.settings.setupDone, undefined);
    assert.equal((await state(A.teacher)).state.settings.setupDone, undefined);
    const row = (await state(A.admin)).state.audit.find((x) => x.target === "Setup list" || x.setting === "Setup list" || JSON.stringify(x).includes("Setup list"));
    assert.ok(JSON.stringify(row).includes("places checked"));
  });

  test("a place's location can be changed, for this school only", async () => {
    const set = (cookie, location) => call(r.command, { cookie, body: { type: "update-policy", destinationId: "nurse", patch: { location } } });
    assert.equal((await set(A.admin, "Room 7, by the gym")).status, 200);
    assert.equal((await set(A.teacher, "Nowhere")).status, 403);
    assert.equal((await set(A.admin, "x".repeat(81))).status, 400);
    assert.equal((await state(A.student)).state.settings.policies.nurse.location, "Room 7, by the gym");
    assert.equal((await state(B.student)).state.settings.policies.nurse.location, undefined);
  });
});

test("a crash report is logged without personal details, and limited", async () => {
  const lines = [];
  const real = console.error;
  console.error = (l) => lines.push(l);
  try {
    const send = (body, headers) => call(r.pageError, { body, headers: { "x-forwarded-for": "10.9.9.9", ...headers } });
    assert.equal((await send({ message: "TypeError: jo@school.test 6039312434\nforged line", page: "/app#people" })).status, 200);
    assert.match(lines[0], /\[email\] \[number\] forged line/);
    assert.ok(!/jo@school|6039312434/.test(lines[0]));
    assert.equal((await send({ message: "x" }, { "x-realpass": "" })).status, 403);
    let last;
    for (let i = 0; i < 21; i++) last = await send({ message: "x" });
    assert.equal(last.status, 429);
  } finally {
    console.error = real;
  }
});
