// Unit tests for occupancy-based automatic bathroom approval.
// Run: npm run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { bathroomDecision, readingTrusted } from "../../src/lib/auto-approval.ts";
import { passCode } from "../../src/lib/passes.ts";
import { resolvePolicy } from "../../src/lib/policy.ts";
import { reducer } from "../../src/lib/reducer.ts";
import { createInitialState } from "../../src/lib/seed.ts";

const REAL_NOW = new Date("2026-12-16T15:00:00Z").getTime(); // a Wednesday
const fresh = () => createInitialState(REAL_NOW);
const now = (s) => REAL_NOW + s.clockOffset;
const JORDAN = "s-jordan";
const BATH = "b3-boys";
const room = { inside: 1, capacity: 4, accuracy: "high" };
const full = { inside: 4, capacity: 4, accuracy: "high" };
const unsure = { inside: 0, capacity: 4, accuracy: "insufficient" };

function decide(state, reading, dest = BATH) {
  return bathroomDecision(state.settings, resolvePolicy(state, JORDAN, dest, now(state)), dest, reading);
}
function withAuto(state, patch) {
  return { ...state, settings: { ...state.settings, autoApproval: { ...state.settings.autoApproval, ...patch } } };
}
function request(state, reading, dest = BATH) {
  const next = reducer(state, { type: "REQUEST", now: now(state), studentId: JORDAN, destinationId: dest, reason: "Restroom break", occupancy: reading });
  return { next, pass: next.passes.find((p) => p.studentId === JORDAN && (p.status === "pending" || p.status === "active")) };
}

test("approves a bathroom with room and trusted counts", () => {
  const d = decide(fresh(), room);
  assert.equal(d.kind, "approve");
  assert.match(d.note, /about 1 of 4 inside/);
});

test("full bathroom goes to the teacher by default", () => {
  const d = decide(fresh(), full);
  assert.equal(d.kind, "teacher");
  assert.equal(d.code, "full");
});

test("full bathroom makes the student wait when configured", () => {
  assert.equal(decide(withAuto(fresh(), { whenFull: "wait" }), full).kind, "wait");
});

test("never assumes empty when the count is unreliable or missing", () => {
  const s = fresh();
  for (const r of [unsure, { ...room, accuracy: "low" }, undefined]) {
    const d = decide(s, r);
    assert.equal(d.kind, "teacher", `reading ${JSON.stringify(r)}`);
    assert.equal(d.code, "sensor");
  }
});

test("pass-limits-only fallback approves on pass limits without trusting the count", () => {
  const d = decide(withAuto(fresh(), { whenSensorUnreliable: "passes-only" }), unsure);
  assert.equal(d.kind, "approve");
  assert.match(d.note, /pass limits only/);
});

test("minimum accuracy setting is respected", () => {
  const s = withAuto(fresh(), { minAccuracy: "high" });
  assert.equal(readingTrusted({ ...room, accuracy: "medium" }, s.settings), false);
  assert.equal(readingTrusted(room, s.settings), true);
  assert.equal(decide(s, { ...room, accuracy: "medium" }).code, "sensor");
});

test("turning automatic approval off sends every bathroom request to a teacher", () => {
  const d = decide(withAuto(fresh(), { enabled: false }), room);
  assert.equal(d.kind, "teacher");
  assert.equal(d.code, "off");
});

test("a bathroom set to teacher approval is not auto-approved", () => {
  const s = fresh();
  const t = { ...s, settings: { ...s.settings, policies: { ...s.settings.policies, [BATH]: { ...s.settings.policies[BATH], approval: "teacher" } } } };
  assert.equal(decide(t, room).code, "policy");
});

test("non-bathroom destinations are not decided by occupancy", () => {
  assert.equal(decide(fresh(), room, "library"), null);
});

test("reducer: request with room starts the pass immediately", () => {
  const { pass } = request(fresh(), room);
  assert.equal(pass.status, "active");
  assert.equal(pass.decidedBy, "policy");
  assert.match(pass.autoNote, /about 1 of 4 inside/);
});

test("reducer: request to a full bathroom waits for the teacher with a reason", () => {
  const { pass } = request(fresh(), full);
  assert.equal(pass.status, "pending");
  assert.match(pass.autoNote, /full right now/);
});

test("reducer: unreliable sensor routes to teacher; 'wait' mode creates no pass", () => {
  assert.equal(request(fresh(), unsure).pass.status, "pending");
  const waited = request(withAuto(fresh(), { whenFull: "wait" }), full);
  assert.equal(waited.pass, undefined);
});

test("reducer: closed bathroom refuses the request", () => {
  const s = fresh();
  const closed = reducer(s, { type: "UPDATE_POLICY", now: now(s), destinationId: BATH, patch: { status: "closed", statusReason: "Cleaning" }, actor: { name: "Test", role: "Administrator" } });
  assert.equal(request(closed, room).pass, undefined);
});

test("pass codes are four digits and stable", () => {
  const p = { id: "P-1001", startedAt: 123456, requestedAt: 120000 };
  assert.match(passCode(p), /^\d{4}$/);
  assert.equal(passCode(p), passCode({ ...p }));
  assert.notEqual(passCode(p), passCode({ ...p, id: "P-1002" }));
});
