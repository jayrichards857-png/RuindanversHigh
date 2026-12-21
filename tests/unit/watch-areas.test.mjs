// Unit tests for the simulated hallway cameras with watch areas (lingering during class).
// Run: npm run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRequest, createSim, step } from "../../src/lib/engine.ts";
import { mulberry32 } from "../../src/lib/random.ts";
import { blockAt } from "../../src/lib/schedule.ts";
import { HALLWAY_ZONES, STUDENTS, TEACHERS } from "../../src/lib/school.ts";
import { createInitialState } from "../../src/lib/seed.ts";
import { lingering } from "../../src/lib/zones.ts";
import { validateSettings } from "../../src/server/validate-settings.ts";
import { demoDirectory } from "../../src/lib/demo-schools.ts";

const REAL_NOW = new Date("2026-12-16T15:00:00Z").getTime(); // a Wednesday; the demo opens at 10:02, in class
const MIN = 60_000;

function world(mode = "simulated", realNow = REAL_NOW) {
  const state = createInitialState(realNow);
  return { state, sim: createSim(state, mode, realNow, mulberry32(7)) };
}
const lingerAlerts = (w) => w.state.alerts.filter((a) => a.type === "area-lingering");
const openLinger = (w) => lingerAlerts(w).filter((a) => a.status !== "resolved");

test("four cameras per floor: main hallway, both stairwells, a back hallway; never a bathroom", () => {
  assert.equal(HALLWAY_ZONES.length, 12);
  assert.equal(new Set(HALLWAY_ZONES.map((z) => z.id)).size, 12);
  assert.equal(new Set(HALLWAY_ZONES.map((z) => z.name)).size, 12);
  for (const floor of [1, 2, 3]) {
    const kinds = HALLWAY_ZONES.filter((z) => z.floor === floor).map((z) => z.kind).sort();
    assert.deepEqual(kinds, ["back-hallway", "hallway", "stairwell", "stairwell"]);
  }
  for (const code of ["RPS-DEMO-2085", "RPS-DEMO-3016"]) {
    const zones = demoDirectory(code).zones;
    assert.equal(new Set(zones.map((z) => z.name)).size, 12, code);
    zones.forEach((z, i) => assert.equal(z.kind, HALLWAY_ZONES[i].kind, `${code} ${z.id}`));
  }
  for (const z of HALLWAY_ZONES) assert.doesNotMatch(`${z.name} ${z.area} ${z.view}`, /bathroom|restroom|locker room/i);
  // Each demo school names its own areas.
  assert.equal(demoDirectory("RPS-DEMO-2085").zones[1].name, "Under the north stairwell");
  assert.equal(demoDirectory("RPS-DEMO-3016").zones[1].name, "Under the harbor stairwell");
});

test("figures carry only a throwaway track id and times: nothing that could identify anyone", () => {
  const w = world();
  const people = Object.values(w.sim.zones).flatMap((z) => z.people);
  assert.ok(people.length > 0);
  for (const p of people) assert.deepEqual(Object.keys(p).sort(), ["dir", "id", "leaveAt", "since", "still", "x", "y"]);
});

test("during class, people staying past the limit raise an anonymous alert for staff to look", () => {
  const w = step(world(), REAL_NOW + 2000, mulberry32(3));
  assert.equal(blockAt(REAL_NOW + w.state.clockOffset).kind, "class");
  const alerts = openLinger(w);
  assert.equal(alerts.length, 1);
  const a = alerts[0];
  assert.equal(a.key, "linger:CAM-1U");
  assert.equal(a.zoneId, "CAM-1U");
  assert.equal(a.source, "anonymous-sensors");
  assert.equal(a.scope, "admin");
  assert.equal(a.severity, "info");
  assert.equal(a.studentId, undefined);
  assert.equal(a.passId, undefined);
  assert.match(a.detail, /^2 people have stayed under the east stairwell for 5\+ minutes during /);
  assert.match(a.why, /not evidence that anyone is skipping/);
  // Never names, guesses or accuses anyone.
  const text = `${a.title} ${a.detail} ${a.why}`;
  for (const s of STUDENTS) assert.ok(!text.includes(`${s.firstName} ${s.lastName}`));
  assert.doesNotMatch(text, /students? (were|was|are|is) skipping|caught|truant|violation by/i);
});

test("ask staff to check names the place, not a person", () => {
  const w = step(world(), REAL_NOW + 2000, mulberry32(3));
  const r = checkRequest(w.state, openLinger(w)[0].id);
  assert.equal(r.floor, 1);
  assert.match(r.text, /Under the east stairwell \(CAM-1U\)/);
  assert.match(r.text, /nobody identified/);
  for (const s of STUDENTS) assert.ok(!r.text.includes(s.firstName + " " + s.lastName));
  for (const t of TEACHERS) assert.ok(!r.text.includes(t.name));
});

test("a longer limit clears the alert; the limit is validated", () => {
  let w = step(world(), REAL_NOW + 2000, mulberry32(3));
  assert.equal(openLinger(w).length, 1);
  w = { ...w, state: { ...w.state, settings: { ...w.state.settings, lingerMinutes: 15 } } };
  w = step(w, REAL_NOW + 4000, mulberry32(4));
  assert.equal(openLinger(w).length, 0);
  assert.equal(lingerAlerts(w)[0].status, "resolved");

  const base = createInitialState(REAL_NOW).settings;
  assert.doesNotThrow(() => validateSettings({ ...base, lingerMinutes: 7 }));
  assert.doesNotThrow(() => validateSettings({ ...base, lingerMinutes: undefined }));
  assert.throws(() => validateSettings({ ...base, lingerMinutes: 1 }), /at least 2/);
  assert.throws(() => validateSettings({ ...base, lingerMinutes: 31 }), /at most 30/);
  assert.throws(() => validateSettings({ ...base, lingerMinutes: 4.5 }), /whole number/);
});

test("people gathering outside class time are not flagged", () => {
  const w0 = world();
  const t0 = REAL_NOW + w0.state.clockOffset;
  let minutes = 1;
  while (blockAt(t0 + minutes * MIN).kind === "class") minutes++;
  const real = REAL_NOW + minutes * MIN;
  const t = real + w0.state.clockOffset;
  assert.notEqual(blockAt(t).kind, "class");
  // A group that has been in a stairwell area for 9 minutes, right now.
  const zones = { ...w0.sim.zones };
  const id = "CAM-2U";
  zones[id] = { ...zones[id], asOf: t, people: [{ id: `${id}-900`, since: t - 9 * MIN, leaveAt: t + 10 * MIN, x: 0.7, y: 0.7, still: true, dir: 1 }] };
  const w = step({ state: w0.state, sim: { ...w0.sim, zones, lastTick: t, timers: { background: real, ai: real, chat: real } } }, real, mulberry32(5));
  assert.equal(lingering(w.sim.zones[id], 5).length, 1);
  assert.ok(!openLinger(w).some((a) => a.zoneId === id));
});

test("a paused feed freezes the watch areas; nothing is replayed on resume", () => {
  let w = world();
  const paused = { ...w, state: { ...w.state, settings: { ...w.state.settings, cameraFeedRunning: false } } };
  const before = JSON.stringify(paused.sim.zones);
  w = step(paused, REAL_NOW + 60_000, mulberry32(1));
  assert.equal(JSON.stringify(w.sim.zones), before);
  // Resume three minutes later: figures keep the time they had in view.
  const resumed = { ...w, state: { ...w.state, settings: { ...w.state.settings, cameraFeedRunning: true } } };
  const firstGroup = paused.sim.zones["CAM-1U"].people.find((p) => p.still);
  w = step(resumed, REAL_NOW + 180_000, mulberry32(2));
  const again = w.sim.zones["CAM-1U"].people.find((p) => p.id === firstGroup.id);
  assert.ok(again, "the group is still in view after the pause");
  const dwellBefore = paused.sim.zones["CAM-1U"].asOf - firstGroup.since;
  const dwellAfter = w.sim.zones["CAM-1U"].asOf - again.since;
  assert.ok(dwellAfter - dwellBefore < 3 * 60_000 - 30_000, "paused time does not count as time spent in the area");
});

test("real schools have no watch areas and no lingering alerts", () => {
  const w = step(world("hardware"), REAL_NOW + 2000, mulberry32(3));
  assert.deepEqual(w.sim.zones, {});
  assert.equal(lingerAlerts(w).length, 0);
});

test("a demo saved before watch areas existed opens with the usual starting picture", () => {
  const w0 = world();
  const { zones: _dropped, ...old } = w0.sim;
  const w = step({ state: w0.state, sim: old }, REAL_NOW + 2000, mulberry32(3));
  assert.equal(Object.keys(w.sim.zones).length, 12);
  assert.equal(lingering(w.sim.zones["CAM-1U"], 5).length, 2);
  assert.equal(openLinger(w).length, 1);
});

test("over a class period, new groups appear now and then, not constantly", () => {
  // Simulate 40 minutes of class in 5-second steps and count lingering alerts raised.
  let w = world();
  const t0 = REAL_NOW + w.state.clockOffset;
  let minutes = 0;
  while (blockAt(t0 + (minutes + 1) * MIN).kind === "class" && minutes < 40) minutes++;
  const rnd = mulberry32(11);
  for (let s = 5; s <= minutes * 60; s += 5) w = step(w, REAL_NOW + s * 1000, rnd);
  const raised = lingerAlerts(w).length;
  assert.ok(raised >= 1 && raised <= 12, `raised ${raised} lingering alerts in ${minutes} minutes`);
});
