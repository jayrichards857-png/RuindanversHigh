// The five area states, staff checks, Emergency Secure Mode, and the cameras
// that feed them, through the real server. The rule behind all of it: nothing
// but a named person who went there and looked can make a place "verified
// empty", and that ends after 10 minutes or as soon as anything is noticed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, mock, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const MIN = 60_000;
mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 16, 10, 0) });
const wait = (ms) => mock.timers.setTime(Date.now() + ms);

const app = await openApp();
after(app.cleanup);
const { routes: r, sql } = app;
const A = await newSchool(app, "ARE-1");
const B = await newSchool(app, "ARE-2");
A.monitor = await A.join(await A.invite({ email: "m@are.test", role: "monitor", name: "Mo Nitor" }), "Mo Nitor");

const EMAIL = { admin: () => A.email("admin"), monitor: () => "m@are.test", teacher: () => A.email("teacher"), student: () => A.email("student") };
/** A long wait: everyone signs in again afterwards, because their sessions are over. */
async function later(ms) {
  wait(ms);
  for (const [who, email] of Object.entries(EMAIL)) A[who] = (await call(r.login, { body: { code: A.code, email: email(), password: PASSWORD } })).cookie;
  B.admin = (await call(r.login, { body: { code: B.code, email: B.email("admin"), password: PASSWORD } })).cookie;
}
/** To the middle of the next lesson, when routine passes are open. */
const toClass = () => later([590, 660, 750, 810, 870].map((m) => Date.UTC(2026, 11, 16) + m * MIN).find((t) => t > Date.now()) - Date.now());
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const bearer = (key) => ({ authorization: `Bearer ${key}` });
const snap = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot;
const cmd = (cookie, body) => call(r.command, { cookie, body });
const area = async (id, cookie = A.admin) => (await snap(cookie)).sim.areas.find((a) => a.id === id);
const check = (cookie, areaId) => cmd(cookie, { type: "check-area", areaId, wentAndLooked: true });
const event = (type, zone, data, more = {}) => ({ event_id: randomUUID(), zone_id: zone, event_type: type, event_timestamp: iso(), event_data: data, ...more });
const send = (key, events) => call(r.events, { headers: bearer(key), body: { schema_version: "1.0", sent_at: iso(), events } });
const people = (zone, occupancy, reliability = "high") => event("area.occupancy", zone, { occupancy, reliability });
/** Alerts are looked at every two seconds. */
const openAlerts = async (type) => wait(2500) ?? (await snap(A.admin)).state.alerts.filter((a) => a.type === type && a.status !== "resolved");
const save = (g, plan, s = A) => call(r.cameras, { cookie: s.admin, body: { op: "save", deviceId: g.id, plan } });
const confirm = (id, ok = true, s = A) => call(r.cameras, { cookie: s.admin, body: { op: "confirm-view", cameraId: id, nothingPrivateInView: ok } });
const config = async (g) => (await call(r.edgeConfig, { method: "GET", headers: bearer(g.key) })).data;

const ABILITY = { runtimes: ["cpu"], models: [{ name: "people", version: "1", ready: true }] };
const CAMERA = { key: "hall-2-east", name: "Second-floor hall, east", source: "onvif", details: { manufacturer: "Acme", model: "C1", firmware: "1.2", protocols: ["onvif-t", "rtsp"], width: 1920, height: 1080, fps: 25, codec: "h264" },
  zones: [{ key: "floor", name: "Hall floor", shape: "area", points: [[0, 0.4], [1, 0.4], [1, 1], [0, 1]] }, { key: "line", name: "Library door", shape: "line", points: [[0.2, 0.5], [0.4, 0.5]] }] };

/** A gateway that signed up, is live, and listed these cameras. */
async function gateway(name, s = A, cameras = [CAMERA], ability = ABILITY) {
  const made = await call(r.devices, { cookie: s.admin, body: { kind: "gateway", name } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal(made.data.token, undefined, "nobody sees a gateway's key");
  const key = (await call(r.enroll, { body: { code: made.data.code } })).data.key;
  const g = { id: made.data.id, code: made.data.code, key };
  g.list = (list = cameras, can = ability) => call(r.inventory, { headers: bearer(key), body: { schema_version: "1.0", sent_at: iso(), ability: can, cameras: list } });
  g.beat = (more = {}) => call(r.heartbeat, { headers: bearer(key), body: { schema_version: "1.0", sent_at: iso(), queue: { depth: 0, oldest_s: 0 }, cameras: g.cams.map((c) => ({ camera_id: c.camera_id, status: "online" })), ...more } });
  const listed = await g.list();
  assert.equal(listed.status, 200, JSON.stringify(listed.data));
  g.cams = listed.data.cameras;
  assert.equal((await call(r.deviceMode, { cookie: s.admin, body: { id: g.id, mode: "live" } })).status, 200);
  return g;
}

describe("a gateway signs up", () => {
  test("the code works once, for an hour, and leads to a gateway in test mode", async () => {
    const made = (await call(r.devices, { cookie: A.admin, body: { kind: "gateway", name: "Box" } })).data;
    const first = await call(r.enroll, { body: { code: made.code } });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal((await call(r.enroll, { body: { code: made.code } })).status, 401, "used");
    assert.equal((await call(r.heartbeat, { headers: bearer(first.data.key), body: { schema_version: "1.0", sent_at: iso() } })).data.mode, "test");
    const again = (await call(r.renewDevice, { cookie: A.admin, body: { id: made.id } })).data;
    assert.ok(again.code && !again.token);
    await later(61 * MIN);
    assert.equal((await call(r.enroll, { body: { code: again.code } })).status, 401, "too old");
    const third = (await call(r.renewDevice, { cookie: A.admin, body: { id: made.id } })).data;
    const fresh = await call(r.enroll, { body: { code: third.code } });
    assert.equal(fresh.status, 201);
    assert.equal((await call(r.heartbeat, { headers: bearer(first.data.key), body: { schema_version: "1.0", sent_at: iso() } })).status, 401, "a new box replaces the old one");
    // It can change its own key.
    const own = (await call(r.edgeKey, { headers: bearer(fresh.data.key) })).data.key;
    assert.equal((await call(r.edgeConfig, { method: "GET", headers: bearer(own) })).status, 200);
  });
});

describe("cameras", () => {
  let g, cam, floor, line;
  const plan = (zones, modules = ["camera-health"]) => ({ cameras: [{ cameraId: cam, modules, zones }] });
  before(async () => {
    g = await gateway("Hall gateway");
    cam = g.cams[0].camera_id;
    [floor, line] = g.cams[0].zones.map((z) => z.zone_id);
    await g.beat();
  });

  test("being found switches nothing on, and nothing can be switched on before someone looked at the view", async () => {
    assert.deepEqual((await config(g)).cameras, []);
    assert.equal((await send(g.key, [people(floor, 3)])).data.rejected[0].code, "module_not_active");
    const no = await save(g, plan([{ zoneId: floor, areaId: "hall-2", modules: ["area-occupancy"] }]));
    assert.equal(no.status, 409);
    assert.match(no.data.error, /confirm that no bathroom/);
    assert.equal((await confirm(cam)).status, 200);
    const seen = (await call(r.cameras, { method: "GET", cookie: A.admin })).data.gateways.find((x) => x.id === g.id);
    assert.equal(seen.cameras[0].viewOk.by, "Admin ARE-1");
    const yes = await save(g, plan([{ zoneId: floor, areaId: "hall-2", modules: ["area-occupancy"], fps: 2 }]));
    assert.deepEqual([yes.status, yes.data.version], [200, 1]);
    const c = await config(g);
    assert.deepEqual([c.config_version, c.mode, c.cameras[0].camera_id, c.cameras[0].modules, c.cameras[0].zones[0].modules, c.cameras[0].zones[0].fps], [1, "live", cam, ["camera-health"], ["area-occupancy"], 2]);
    assert.equal((await g.beat()).data.config_version, 1, "a heartbeat says there is a new setup");
  });

  test("what can't be switched on, and why", async () => {
    const why = async (zones, modules) => (await save(g, plan(zones, modules))).data.error ?? "";
    assert.match(await why([{ zoneId: line, areaId: "hall-2", modules: ["area-occupancy"] }]), /needs a drawn area/);
    assert.match(await why([{ zoneId: floor, areaId: "hall-2", modules: ["crowd-density"] }]), /how many people is crowded/);
    assert.match(await why([{ zoneId: floor, areaId: "hall-2", modules: ["safety-events"] }]), /Only in test mode/);
    assert.match(await why([{ zoneId: floor, areaId: "b2-boys", modules: ["area-occupancy"] }]), /choose which area/, "a bathroom is not an area");
    assert.match(await why([], ["area-occupancy"]), /needs a drawn area/);
    assert.match(await why([{ zoneId: "zn_other", areaId: "hall-2", modules: ["area-occupancy"] }]), /no longer exists/);
    assert.equal((await save(g, plan([{ zoneId: floor, areaId: "hall-2", modules: ["face-recognition"] }]))).status, 400);
    await g.list([CAMERA], { runtimes: ["cpu"], models: [{ name: "people", version: "1", ready: false, problem: "The file is damaged" }] });
    assert.match(await why([{ zoneId: floor, areaId: "hall-2", modules: ["area-occupancy"] }]), /The file is damaged/);
    await g.list();
    assert.equal((await config(g)).config_version, 1, "nothing changed");
  });

  test("a camera's address or password is never accepted, stored or shown", async () => {
    for (const bad of [{ ...CAMERA, url: "rtsp://10.0.0.4/1" }, { ...CAMERA, password: "x" }, { ...CAMERA, name: "rtsp://admin:pw@10.0.0.4/1" }, { ...CAMERA, name: "Hall 10.0.0.4" }, { ...CAMERA, details: { ...CAMERA.details, serial: "A1" } }, { ...CAMERA, details: { model: "admin@cam" } }, { ...CAMERA, snapshot: "data:image/png;base64,AA" }]) assert.equal((await g.list([bad])).status, 400, JSON.stringify(bad).slice(0, 90));
    assert.equal((await config(g)).cameras.length, 1, "a refused list changes nothing");
  });

  test("a name that points at a bathroom or changing area is refused, whoever confirms it", async () => {
    await g.list([CAMERA, { ...CAMERA, key: "x", name: "Outside boys' restroom" }]);
    const bad = (await call(r.cameras, { method: "GET", cookie: A.admin })).data.gateways.find((x) => x.id === g.id).cameras.find((c) => c.key === "x");
    assert.equal((await confirm(bad.id)).status, 409);
    await g.list();
  });

  test("gateways can't send anything about a bathroom", async () => {
    for (const zone of ["b1-boys", "b2-girls"]) for (const e of [event("doorway.crossing", zone, { direction: "entry" }), people(zone, 1)]) assert.equal((await send(g.key, [e])).data.rejected[0].code, "unknown_zone");
    assert.equal((await call(r.hardware, { headers: bearer(g.key), body: { facilityId: "b1-boys", events: [{ direction: "entry", at: Date.now() }] } })).status, 403);
  });

  test("what the camera sees becomes the area's state. Nobody in view is never 'empty'", async () => {
    assert.equal((await area("hall-2")).status, "unavailable", "switched on, but nothing has come in yet");
    await send(g.key, [people(floor, 4)]);
    let a = await area("hall-2");
    assert.deepEqual([a.status, a.count], ["occupied", 4]);
    wait(2 * MIN);
    await send(g.key, [people(floor, 0)]);
    await g.beat();
    a = await area("hall-2");
    assert.equal(a.status, "unknown");
    assert.match(a.basis, /doesn't prove it is empty/);
    assert.equal((await area("stairs-1")).status, "unknown", "nothing watches it");
    assert.deepEqual((await snap(A.student)).sim.areas, [], "students don't see any of this");
    assert.equal((await area("hall-2", B.admin)).status, "unknown", "the other school has its own second-floor hallway");
  });

  test("a camera that is blocked, turned, dark, frozen or gone says so", async () => {
    const says = async (status) => {
      await send(g.key, [event("camera.status", cam, { status }), people(floor, 0)]);
      return (await area("hall-2")).status;
    };
    assert.deepEqual([await says("obstructed"), await says("moved"), await says("dark"), await says("frozen"), await says("degraded"), await says("offline")], ["unreliable", "unreliable", "unreliable", "unreliable", "unreliable", "unavailable"]);
    assert.equal((await openAlerts("camera-problem")).length, 1);
    assert.equal(await says("online"), "unknown");
    assert.equal((await openAlerts("camera-problem")).length, 0);
    await send(g.key, [people(floor, 0, "low")]);
    assert.equal((await area("hall-2")).status, "unreliable");
    await send(g.key, [people(floor, 0)]);
    wait(4 * MIN);
    assert.equal((await area("hall-2")).status, "unavailable", "the gateway went silent");
    await g.beat();
    await send(g.key, [people(floor, 0)]);
    assert.equal((await area("hall-2")).status, "unknown");
  });

  test("older numbers never replace newer ones, and the same event counts once", async () => {
    await send(g.key, [people(floor, 2)]);
    await send(g.key, [{ ...people(floor, 9), event_timestamp: iso(Date.now() - MIN) }]);
    assert.equal((await area("hall-2")).count, 2);
    const e = people(floor, 5);
    assert.deepEqual([(await send(g.key, [e])).data.accepted, (await send(g.key, [e])).data.duplicates], [1, 1]);
  });

  test("crowding: an alert after a minute over the limit, not for a moment, and it clears", async () => {
    assert.equal((await call(r.building, { cookie: A.admin, body: { op: "change-area", id: "hall-2", name: "Second-floor hallway", floor: 2, capacity: 10 } })).status, 200);
    assert.equal((await save(g, plan([{ zoneId: floor, areaId: "hall-2", modules: ["area-occupancy", "crowd-density"] }, { zoneId: line, areaId: "hall-2", modules: ["movement-flow"] }]))).status, 200);
    await send(g.key, [people(floor, 12)]);
    await g.beat();
    assert.equal((await openAlerts("area-crowded")).length, 0);
    wait(70_000);
    await send(g.key, [people(floor, 13)]);
    const [a] = await openAlerts("area-crowded");
    assert.match(a.title, /Second-floor hallway is crowded/);
    await send(g.key, [people(floor, 3)]);
    assert.equal((await openAlerts("area-crowded")).length, 0);
  });

  test("movement: only totals per quarter of an hour", async () => {
    await send(g.key, [event("flow.totals", line, { window_s: 60, in: 4, out: 1 }), event("flow.totals", line, { window_s: 60, in: 2, out: 2 })]);
    const flow = (await call(r.cameras, { method: "GET", cookie: A.admin })).data.flow;
    assert.deepEqual(flow.map((f) => [f.zoneId, f.in, f.out]), [[line, 6, 3]]);
  });

  test("back to an earlier setup makes a new version; taking the confirmation back stops the camera at once", async () => {
    const x = await call(r.cameras, { cookie: A.admin, body: { op: "go-back", deviceId: g.id, version: 1 } });
    assert.deepEqual([x.status, x.data.version], [200, 3]);
    assert.deepEqual((await config(g)).cameras[0].zones.map((z) => z.modules), [["area-occupancy"]]);
    assert.equal((await confirm(cam, false)).status, 200);
    assert.deepEqual([(await config(g)).config_version, (await config(g)).cameras], [4, []]);
    assert.equal((await send(g.key, [people(floor, 3)])).data.rejected[0].code, "module_not_active");
    assert.equal((await area("hall-2")).status, "unknown");
    // Even the older version can't bring it back without a new look.
    assert.equal((await call(r.cameras, { cookie: A.admin, body: { op: "go-back", deviceId: g.id, version: 1 } })).status, 409);
    await confirm(cam);
    await save(g, plan([{ zoneId: floor, areaId: "hall-2", modules: ["area-occupancy"] }]));
    const log = (await sql.all("SELECT type FROM access_events WHERE school_id = ? AND type LIKE 'cameras.%'", A.schoolId)).map((e) => e.type);
    for (const t of ["cameras.found", "cameras.confirmed", "cameras.changed"]) assert.ok(log.includes(t), t);
  });

  test("a camera that disappears from the list is off, and has to be confirmed again when it comes back", async () => {
    await g.list([]);
    assert.deepEqual((await config(g)).cameras, []);
    await g.list();
    assert.deepEqual((await config(g)).cameras, []);
    await confirm(cam);
    assert.equal((await config(g)).cameras.length, 1);
    await g.beat();
  });

  test("unusual safety events: only in test mode, and never in front of anyone", async () => {
    const t = await gateway("Trial gateway", A, [{ ...CAMERA, key: "trial" }]);
    const z = t.cams[0].zones[0].zone_id;
    const signal = event("safety.signal", z, { kind: "fall-candidate", confidence: 0.6 });
    assert.equal((await send(t.key, [signal])).data.rejected[0].code, "module_not_active");
    await call(r.deviceMode, { cookie: A.admin, body: { id: t.id, mode: "test" } });
    await confirm(t.cams[0].camera_id);
    const trial = { cameras: [{ cameraId: t.cams[0].camera_id, modules: [], zones: [{ zoneId: z, areaId: "hall-3", modules: ["safety-events"] }] }] };
    assert.equal((await save(t, trial)).status, 200);
    const before = JSON.stringify((await snap(A.admin)).state.alerts);
    assert.equal((await send(t.key, [event("safety.signal", z, { kind: "fall-candidate", confidence: 0.6 }), people(z, 40)])).data.test, 2);
    assert.equal(JSON.stringify((await snap(A.admin)).state.alerts), before);
    assert.equal((await area("hall-3")).status, "unknown");
    const live = await call(r.deviceMode, { cookie: A.admin, body: { id: t.id, mode: "live" } });
    assert.equal(live.status, 409);
    assert.match(live.data.error, /Switch off/);
    await call(r.revokeDevice, { cookie: A.admin, body: { id: t.id } });
  });

  test("schools: another school's gateway, cameras and setups don't exist", async () => {
    const theirs = await gateway("Their gateway", B);
    const mine = await call(r.cameras, { method: "GET", cookie: A.admin });
    assert.ok(!JSON.stringify(mine.data).includes(theirs.id));
    assert.equal((await confirm(theirs.cams[0].camera_id)).status, 404);
    assert.equal((await save(theirs, { cameras: [] })).status, 404);
    assert.equal((await send(theirs.key, [people(floor, 9)])).data.rejected[0].code, "unknown_zone");
    assert.equal((await call(r.testEvents, { method: "GET", cookie: A.admin, url: `http://localhost:3000/api/x?id=${theirs.id}` })).data.events.length, 0);
  });

  describe("a staff check", () => {
    before(async () => {
      wait(2 * MIN);
      await g.beat();
      await send(g.key, [people(floor, 0)]);
    });

    test("only a named member of staff who went there; 10 minutes; then it is unknown again", async () => {
      assert.equal((await check(A.student, "hall-2")).status, 403);
      assert.equal((await check(A.teacher, "hall-2")).status, 403, "teachers only when the school allows it");
      for (const body of [{ areaId: "hall-2" }, { areaId: "hall-2", wentAndLooked: false }, { areaId: "hall-2", wentAndLooked: "yes" }]) assert.equal((await cmd(A.monitor, { type: "check-area", ...body })).status, 400);
      assert.equal((await check(A.monitor, "nowhere")).status, 404);
      assert.equal((await check(A.monitor, "hall-2")).status, 200);
      let a = await area("hall-2");
      assert.deepEqual([a.status, a.check.by, a.check.until - a.check.at], ["verified-empty", "Mo Nitor", 10 * MIN]);
      const said = (await snap(A.admin)).state.audit.find((x) => x.action === "area.checked");
      assert.deepEqual([said.actor, said.target], ["Mo Nitor", "Second-floor hallway"]);
      for (let i = 0; i < 5; i++) {
        wait(2 * MIN - (i === 4 ? 1000 : 0));
        await g.beat();
        await send(g.key, [people(floor, 0)]);
      }
      assert.equal((await area("hall-2")).status, "verified-empty", "9:59");
      wait(1000);
      a = await area("hall-2");
      assert.deepEqual([a.status, a.oldCheck.why], ["unknown", "10 minutes passed"]);
    });

    test("ends the moment a camera notices anyone, and doesn't come back when they leave", async () => {
      await check(A.monitor, "hall-2");
      assert.equal((await area("hall-2")).status, "verified-empty");
      wait(MIN);
      await send(g.key, [people(floor, 1)]);
      assert.equal((await area("hall-2")).status, "occupied");
      wait(90_000);
      await send(g.key, [people(floor, 0)]);
      const a = await area("hall-2");
      assert.equal(a.status, "unknown");
      assert.match(a.oldCheck.why, /noticed/);
    });

    test("can't be done while someone is in view", async () => {
      await send(g.key, [people(floor, 2)]);
      const no = await check(A.admin, "hall-2");
      assert.equal(no.status, 409);
      assert.match(no.data.error, /step out of view/);
      wait(61_000);
      await send(g.key, [people(floor, 0)]);
    });

    test("ends when any member of staff says that someone is there", async () => {
      assert.equal((await check(A.monitor, "stairs-1")).status, 200);
      let a = await area("stairs-1");
      assert.equal(a.status, "verified-empty");
      assert.match(a.basis, /Nothing watches it/, "and it says that nobody would notice");
      wait(MIN);
      assert.equal((await cmd(A.student, { type: "someone-there", areaId: "stairs-1" })).status, 403);
      assert.equal((await cmd(A.teacher, { type: "someone-there", areaId: "stairs-1" })).status, 200);
      a = await area("stairs-1");
      assert.equal(a.status, "occupied");
      assert.match(a.basis, /saw someone there/);
    });

    test("a bathroom: ends with the next person at the door or the next pass, and a stuck count goes back to zero", async () => {
      await toClass();
      const d = (await call(r.devices, { cookie: A.admin, body: { name: "Bath door", facilityIds: ["b2-boys"] } })).data;
      const beat = () => call(r.heartbeat, { headers: bearer(d.token), body: { schema_version: "1.0", sent_at: iso() } });
      const cross = (direction) => send(d.token, [event("doorway.crossing", "b2-boys", { direction })]);
      await beat();
      await cross("entry");
      assert.equal((await area("b2-boys")).status, "occupied");
      wait(MIN);
      await beat();
      assert.equal((await check(A.monitor, "b2-boys")).status, 200, "the count says 1, the person who looked says nobody");
      assert.equal((await area("b2-boys")).status, "verified-empty");
      assert.equal((await snap(A.admin)).sim.facilities["b2-boys"].occupancy, 0);
      wait(MIN);
      await cross("entry");
      assert.equal((await area("b2-boys")).status, "occupied");
      await cross("exit");
      const a = await area("b2-boys");
      assert.equal(a.status, "unknown");
      assert.match(a.basis, /doesn't prove it is empty/);
      wait(MIN);
      await check(A.monitor, "b1-girls");
      wait(1000);
      const asked = await cmd(A.student, { type: "request-pass", destinationId: "b1-girls", reason: "Restroom" });
      assert.equal(asked.status, 200, JSON.stringify(asked.data));
      const pass = (await snap(A.admin)).state.passes.find((p) => p.status === "pending");
      if (pass) assert.equal((await cmd(A.teacher, { type: "approve", passId: pass.id })).status, 200);
      const g1 = await area("b1-girls");
      assert.equal(g1.status, "unknown");
      assert.match(g1.oldCheck.why, /A pass to it started/);
      await cmd(A.student, { type: "return", passId: (await snap(A.admin)).state.passes.find((p) => p.status === "active").id });
    });

    test("teachers: when the school allows it, but not while a substitute uses the account", async () => {
      const p = (await snap(A.admin)).state.settings.permissions;
      assert.equal((await cmd(A.admin, { type: "update-settings", patch: { permissions: { ...p, teacherCheckAreas: true } } })).status, 200);
      assert.equal((await check(A.teacher, "stairs-3")).status, 200);
      assert.equal((await cmd(A.admin, { type: "set-coverage", teacherId: A.teacherId, substitute: "Sub Person", reason: "Out" })).status, 200);
      assert.equal((await check(A.teacher, "stairs-3")).status, 403);
      await cmd(A.admin, { type: "end-coverage", teacherId: A.teacherId });
    });

    test("a silent camera doesn't end a check, but the screen says it may miss someone", async () => {
      await g.beat();
      await send(g.key, [people(floor, 0)]);
      await check(A.monitor, "hall-2");
      wait(5 * MIN);
      const a = await area("hall-2");
      assert.equal(a.status, "verified-empty");
      assert.match(a.basis, /may not notice/);
      await g.beat();
    });
  });
});

describe("Emergency Secure Mode", () => {
  before(toClass);

  test("only an administrator turns it on and off, and everyone's screen says so", async () => {
    for (const c of [A.student, A.teacher, A.monitor]) assert.equal((await cmd(c, { type: "start-secure-mode", drill: false })).status, 403);
    assert.equal((await cmd(A.admin, { type: "start-secure-mode" })).status, 400, "it has to say whether this is a drill");
    assert.equal((await cmd(A.admin, { type: "start-secure-mode", drill: false, note: "Smoke near the gym" })).status, 200);
    assert.equal((await cmd(A.admin, { type: "start-secure-mode", drill: true })).status, 409);
    const staff = (await snap(A.monitor)).state.secure;
    assert.deepEqual([staff.by, staff.drill, staff.note], ["Admin ARE-1", false, "Smoke near the gym"]);
    const student = await snap(A.student);
    assert.deepEqual([Boolean(student.state.secure), student.state.secure.by, student.state.secure.note, student.state.checks], [true, "", undefined, undefined]);
    assert.deepEqual(student.sim.areas, []);
    assert.equal((await snap(B.admin)).state.secure, undefined, "the other school goes on as usual");
    assert.ok((await snap(A.teacher)).sim.areas.length > 0, "every member of staff sees the places now");
  });

  test("routine passes wait; an urgent one still reaches a person; nothing is approved by itself", async () => {
    const no = await cmd(A.student, { type: "request-pass", destinationId: "library", reason: "Book" });
    assert.ok(no.status === 409 || no.status === 403, JSON.stringify(no.data).slice(0, 200));
    assert.equal((await cmd(A.student, { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true })).status, 200);
    await later(20 * MIN);
    const p = (await snap(A.admin)).state.passes.find((x) => x.destinationId === "nurse");
    assert.equal(p.status, "pending", "it neither expired nor approved itself");
    assert.equal((await cmd(A.teacher, { type: "approve", passId: p.id })).status, 200);
  });

  test("no place is ever called safe or clear, and turning it off changes no place's state", async () => {
    const before = (await snap(A.admin)).sim.areas.map((a) => [a.id, a.status]);
    assert.ok(before.every(([, s]) => ["occupied", "verified-empty", "unknown", "unavailable", "unreliable"].includes(s)));
    assert.doesNotMatch(JSON.stringify((await snap(A.admin)).sim.areas), /\b(safe|all clear|cleared|secured)\b/i);
    assert.equal((await cmd(A.admin, { type: "end-secure-mode", note: "Fire department left" })).status, 200);
    assert.equal((await cmd(A.admin, { type: "end-secure-mode" })).status, 409);
    assert.deepEqual((await snap(A.admin)).sim.areas.map((a) => [a.id, a.status]), before);
    const log = (await snap(A.admin)).state.audit.filter((x) => x.action.startsWith("secure."));
    assert.deepEqual(log.map((x) => [x.action, x.actor]), [["secure.ended", "Admin ARE-1"], ["secure.started", "Admin ARE-1"]]);
    assert.equal((await snap(A.student)).state.secure, undefined);
  });
});
