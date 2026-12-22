// Doorway sensors: what they may send, that every crossing counts exactly once
// and on the right day, test mode, keys, and noticing when one goes silent.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, mock, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
// A Wednesday, 10:00, in class. The school's time zone is UTC.
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 16, 10, 0) });
const at = (ms) => mock.timers.setTime(ms);

const app = await openApp();
after(app.cleanup);
const { routes: r, sql } = app;
const A = await newSchool(app, "SEN-1");
const B = await newSchool(app, "SEN-2");

/** Hours later the administrators' sessions are over, so they sign in again. */
async function later(ms) {
  at(ms);
  for (const s of [A, B]) s.admin = (await call(r.login, { body: { code: s.code, email: s.email("admin"), password: PASSWORD } })).cookie;
}
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const bearer = (key) => ({ authorization: `Bearer ${key}` });
const snap = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;
const cmd = (cookie, body) => call(r.command, { cookie, body });
const old = (key, facilityId, events) => call(r.hardware, { headers: bearer(key), body: { facilityId, events } });
const crossing = (zone, direction = "entry", ms = Date.now(), more = {}) => ({ event_id: randomUUID(), zone_id: zone, event_type: "doorway.crossing", event_timestamp: iso(ms), event_data: { direction }, ...more });
const send = (key, events) => call(r.events, { headers: bearer(key), body: { schema_version: "1.0", sent_at: iso(), events } });
const beat = (key, more = {}) => call(r.heartbeat, { headers: bearer(key), body: { schema_version: "1.0", sent_at: iso(), software: "door-counter 2.1", queue: { depth: 0, oldest_s: 0 }, ...more } });
const bath = async (id, s = A) => (await snap(s.admin)).sim.facilities[id];
async function sensor(name, facilityIds, more = {}, s = A) {
  const x = await call(r.devices, { cookie: s.admin, body: { name, facilityIds, ...more } });
  assert.equal(x.status, 201, JSON.stringify(x.data));
  return x.data;
}

describe("every crossing counts once", () => {
  let d;
  before(async () => { d = await sensor("Door 1", ["b1-boys", "b1-girls"]); });

  test("the same event twice, in one message or in two, changes nothing", async () => {
    const e = crossing("b1-boys");
    let x = await send(d.token, [e, e]);
    assert.deepEqual([x.status, x.data.accepted, x.data.duplicates], [200, 1, 1]);
    x = await send(d.token, [e, crossing("b1-boys")]);
    assert.deepEqual([x.data.accepted, x.data.duplicates], [1, 1]);
    const f = await bath("b1-boys");
    assert.deepEqual([f.occupancy, f.entriesToday], [2, 2]);
  });

  test("two copies that arrive at the same moment count once", async () => {
    const e = crossing("b1-boys", "exit");
    const both = await Promise.all([send(d.token, [e]), send(d.token, [e])]);
    assert.deepEqual(both.map((x) => x.data.accepted).sort(), [0, 1]);
    assert.equal((await bath("b1-boys")).occupancy, 1);
  });

  test("the first address: sending a message again after a lost answer changes nothing", async () => {
    const events = [{ direction: "entry", at: Date.now() - 5000 }, { direction: "entry", at: Date.now() - 5000 }, { direction: "exit", at: Date.now() - 1000 }];
    assert.deepEqual((await old(d.token, "b1-girls", events)).data, { accepted: 3, duplicates: 0, test: 0 });
    assert.deepEqual((await old(d.token, "b1-girls", events)).data, { accepted: 0, duplicates: 3, test: 0 });
    const f = await bath("b1-girls");
    assert.deepEqual([f.occupancy, f.entriesToday, f.exitsToday], [1, 2, 1]);
  });

  test("a full message of 200 crossings: all are counted and all are stored", async () => {
    const wave = Array.from({ length: 200 }, (_, i) => crossing("b1-girls", i % 2 ? "exit" : "entry", Date.now() - 200_000 + i * 1000));
    const stored = async () => (await sql.one("SELECT count(*)::int AS n FROM occupancy_events WHERE school_id = ? AND facility_id = 'b1-girls'", A.schoolId)).n;
    const start = await stored();
    assert.equal((await send(d.token, wave)).data.accepted, 200);
    const f = await bath("b1-girls");
    assert.deepEqual([f.occupancy, f.entriesToday, f.exitsToday], [1, 102, 101]);
    assert.equal((await stored()) - start, 200);
  });

  test("late and out of order: the number inside and the hour they belong to are still right", async () => {
    const one = await sensor("Late door", ["b3-neutral"]);
    const now = Date.now();
    await send(one.token, [crossing("b3-neutral", "entry", now - 5 * MIN)]);
    await send(one.token, [crossing("b3-neutral", "exit", now - 50 * MIN), crossing("b3-neutral", "entry", now - 55 * MIN)]);
    const f = await bath("b3-neutral");
    assert.deepEqual([f.occupancy, f.entriesToday, f.exitsToday], [1, 2, 1]);
    const minutes = f.history.filter((h) => h.entries || h.exits).map((h) => (now - h.t) / MIN);
    assert.deepEqual(minutes, [55, 50, 5]);
  });

  test("a crossing from before staff set the number doesn't change what they counted", async () => {
    const now = Date.now();
    assert.equal((await cmd(A.admin, { type: "correct-occupancy", facilityId: "b3-neutral", observed: 0, reason: "Looked" })).status, 200);
    at(now + 2 * MIN);
    await send((await sensor("Second late door", ["b3-neutral"])).token, [crossing("b3-neutral", "entry", now - MIN)]);
    assert.equal((await bath("b3-neutral")).occupancy, 0);
  });
});

describe("each day starts at zero", () => {
  test("a count that got stuck in the evening is gone the next morning; yesterday's late events don't bring it back", async () => {
    const d = await sensor("Day door", ["b2-boys"]);
    await later(Date.UTC(2026, 11, 16, 14, 50));
    await send(d.token, [crossing("b2-boys"), crossing("b2-boys")]);
    assert.equal((await bath("b2-boys")).occupancy, 2);
    await later(Date.UTC(2026, 11, 17, 7, 30));
    await send(d.token, [crossing("b2-boys", "entry", Date.UTC(2026, 11, 16, 14, 55))]);
    let f = await bath("b2-boys");
    assert.deepEqual([f.occupancy, f.entriesToday], [0, 0]);
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM occupancy_events WHERE school_id = ? AND facility_id = 'b2-boys'", A.schoolId)).n, 3, "but it is stored for the reports");
    await send(d.token, [crossing("b2-boys")]);
    f = await bath("b2-boys");
    assert.deepEqual([f.occupancy, f.entriesToday], [1, 1]);
  });
});

describe("what is refused", () => {
  let d;
  before(async () => { d = await sensor("Strict door", ["b2-girls"]); });

  test("anything that isn't a count: pictures, names, faces, extra fields", async () => {
    const e = crossing("b2-girls");
    for (const more of [{ image: "data:image/png;base64,AAAA" }, { student_id: "s1" }, { name: "Ada" }, { track_id: 7 }, { event_data: { direction: "entry", face: [0.1] } }, { event_data: { direction: "entry", confidence: 1 } }]) {
      const x = await send(d.token, [{ ...e, ...more }]);
      assert.equal(x.data.accepted, 0, JSON.stringify(more));
      assert.equal(x.data.rejected[0].code, "invalid");
    }
    assert.equal((await call(r.events, { headers: bearer(d.token), body: { schema_version: "1.0", sent_at: iso(), events: [], video: "x" } })).status, 400);
    assert.equal((await old(d.token, "b2-girls", [{ direction: "entry", at: Date.now(), photo: "x" }])).status, 400);
    assert.equal((await beat(d.token, { snapshot: "x" })).status, 400);
    assert.equal((await beat(d.token, { hardware: "rtsp://admin:secret@10.0.0.4/stream" })).status, 400);
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM occupancy_events WHERE school_id = ? AND facility_id = 'b2-girls'", A.schoolId)).n, 0);
  });

  test("times without a zone, from the future, or too old. One bad event doesn't hold up the good ones", async () => {
    const now = Date.now();
    const bad = [crossing("b2-girls", "entry", now + 10 * MIN), crossing("b2-girls", "entry", now - 25 * HOUR), { ...crossing("b2-girls"), event_timestamp: "2026-12-17T07:30:00" }, crossing("b1-boys"), { ...crossing("b2-girls"), event_type: "area.occupancy", event_data: { occupancy: 3, reliability: "high" } }];
    const x = await send(d.token, [...bad, crossing("b2-girls")]);
    assert.equal(x.data.accepted, 1);
    assert.deepEqual(bad.map((e) => x.data.rejected.find((y) => y.event_id === e.event_id)?.code), ["in_future", "too_old", "invalid", "unknown_zone", "not_allowed_here"]);
  });

  test("another school's key changes nothing here", async () => {
    const theirs = await sensor("Their door", ["b2-girls"], {}, B);
    const mine = (await bath("b2-girls")).occupancy;
    assert.equal((await send(theirs.token, [crossing("b2-girls")])).data.accepted, 1);
    assert.equal((await bath("b2-girls")).occupancy, mine);
    assert.equal((await bath("b2-girls", B)).occupancy, 1);
  });

  test("a device that sends far too often is told to wait", async () => {
    const x = await sensor("Loud door", ["b2-girls"]);
    const answers = [];
    for (let i = 0; i < 245; i++) answers.push((await send(x.token, [])).status);
    assert.deepEqual([answers.slice(0, 240).every((s) => s === 200), answers.at(-1)], [true, 429]);
  });
});

describe("test mode", () => {
  test("a device in test mode, or an event marked as a test, never touches a live number", async () => {
    const d = await sensor("New door", ["b3-boys"], { test: true });
    assert.deepEqual([(await send(d.token, [crossing("b3-boys")])).data.test, (await old(d.token, "b3-boys", [{ direction: "entry", at: Date.now() }])).data.test], [1, 1]);
    let f = await bath("b3-boys");
    assert.deepEqual([f.occupancy, f.entriesToday, f.feed], [0, 0, "none"], "and it doesn't count as a sensor either");
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM occupancy_events WHERE school_id = ? AND facility_id = 'b3-boys'", A.schoolId)).n, 0);
    const list = await call(r.testEvents, { method: "GET", cookie: A.admin, url: `http://localhost:3000/api/x?id=${d.id}` });
    assert.deepEqual(list.data.events.map((e) => [e.type, e.zoneId, e.data.direction]), [["doorway.crossing", "b3-boys", "entry"], ["doorway.crossing", "b3-boys", "entry"]]);

    assert.equal((await call(r.deviceMode, { cookie: A.admin, body: { id: d.id, mode: "live" } })).status, 200);
    assert.deepEqual([(await send(d.token, [crossing("b3-boys", "entry", Date.now(), { test: true }), crossing("b3-boys")])).data.test], [1]);
    f = await bath("b3-boys");
    assert.deepEqual([f.occupancy, f.entriesToday], [1, 1]);
    assert.ok((await sql.one("SELECT 1 AS ok FROM access_events WHERE school_id = ? AND type = 'device.mode'", A.schoolId)).ok);
  });
});

describe("keys", () => {
  test("a new key: the old one works until the new one is used, then five minutes more", async () => {
    const d = await sensor("Key door", ["b3-girls"]);
    const x = await call(r.renewDevice, { cookie: A.admin, body: { id: d.id } });
    assert.equal(x.status, 201);
    assert.notEqual(x.data.token, d.token);
    const now = Date.now();
    await later(now + 3 * HOUR);
    assert.equal((await send(d.token, [])).status, 200, "nobody reached the sensor yet");
    assert.equal((await send(x.data.token, [])).status, 200);
    assert.equal((await send(d.token, [])).status, 200);
    at(now + 3 * HOUR + 6 * MIN);
    assert.equal((await send(d.token, [])).status, 401);
    assert.equal((await send(x.data.token, [])).status, 200);
    for (const key of [d.token, x.data.token]) assert.ok(!JSON.stringify(await sql.all("SELECT * FROM devices")).includes(key), "only hashes are stored");
  });

  test("a new key that is never used: the old one still ends after a day. A removed device is out at once", async () => {
    const d = await sensor("Lost door", ["b3-girls"]);
    const x = await call(r.renewDevice, { cookie: A.admin, body: { id: d.id } });
    await later(Date.now() + 24 * HOUR + 1);
    assert.equal((await send(d.token, [])).status, 401);
    assert.equal((await call(r.revokeDevice, { cookie: A.admin, body: { id: d.id } })).status, 200);
    assert.equal((await send(x.data.token, [])).status, 401);
  });
});

describe("noticing a silent sensor", () => {
  test("no movement is fine; no heartbeat is an alert, once, and it clears by itself", async () => {
    const d = await sensor("Beating door", ["b1-boys"]);
    const alerts = async () => (await snap(A.admin)).state.alerts.filter((a) => a.type === "sensor-offline" && a.title.includes("Beating door") && a.status !== "resolved");
    assert.deepEqual(Object.keys((await beat(d.token)).data).sort(), ["config_version", "mode", "server_time"]);
    for (let i = 0; i < 30; i++) {
      at(Date.now() + MIN);
      assert.equal((await beat(d.token)).status, 200);
    }
    assert.equal((await alerts()).length, 0, "half an hour without anyone");
    at(Date.now() + 4 * MIN);
    assert.equal((await alerts()).length, 1);
    assert.equal((await bath("b1-boys")).feed, "offline");
    assert.equal((await alerts()).length, 1, "not another one for each look");
    assert.equal((await beat(d.token)).status, 200);
    assert.equal((await alerts()).length, 0);
    assert.equal((await bath("b1-boys")).feed, "unknown", "the first sensor at this bathroom never sent a heartbeat, so nobody can say");
  });

  test("a sensor with a backlog says so", async () => {
    const d = await sensor("Slow door", ["b3-neutral"]);
    await beat(d.token, { queue: { depth: 900, oldest_s: 700 } });
    const info = (await call(r.devices, { method: "GET", cookie: A.admin })).data.devices.find((x) => x.id === d.id);
    assert.deepEqual([info.online, info.health.queue.depth, info.mode, info.kind], [true, 900, "live", "counter"]);
  });

  test("a clock that is wrong is noticed", async () => {
    const d = await sensor("Clock door", ["b3-neutral"]);
    await call(r.heartbeat, { headers: bearer(d.token), body: { schema_version: "1.0", sent_at: iso(Date.now() + 9 * MIN) } });
    assert.equal((await call(r.devices, { method: "GET", cookie: A.admin })).data.devices.find((x) => x.id === d.id).health.clockSkewMs, 9 * MIN);
  });
});
