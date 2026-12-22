// The building: every school sets up its own. Nothing assumes three floors or
// seven bathrooms, and no private place can become an area a camera watches.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
after(app.cleanup);
const { routes: r, sql } = app;
const A = await newSchool(app, "BLD-1");
const B = await newSchool(app, "BLD-2");
const snap = async (cookie = A.admin) => (await call(r.state, { method: "GET", cookie })).data.snapshot;
const change = (body, cookie = A.admin) => call(r.building, { cookie, body });
const ok = async (body) => {
  const x = await change(body);
  assert.equal(x.status, 200, JSON.stringify(x.data));
  return x.data.id;
};
const cmd = (cookie, body) => call(r.command, { cookie, body });

test("a new school starts with one building, three floors and seven bathrooms", async () => {
  const d = (await snap()).directory;
  assert.deepEqual([d.buildings.length, d.floors.length, d.facilities.length, d.areas.length], [1, 3, 7, 6]);
  assert.deepEqual(d.facilities.map((f) => f.floor), [1, 1, 2, 2, 3, 3, 3]);
});

describe("changing it", () => {
  let annex, basement, newBath;

  test("a second building, a basement, a bathroom there: usable at once", async () => {
    const theirs = JSON.stringify((await snap(B.admin)).directory);
    annex = await ok({ op: "add-building", name: "Annex" });
    basement = Number(await ok({ op: "add-floor", buildingId: annex, name: "Basement", level: -1 }));
    assert.equal(basement, 4, "a number no other floor has");
    newBath = await ok({ op: "add-bathroom", name: "Annex all-gender bathroom", gender: "neutral", floor: basement, location: "Next to the workshop", capacity: 2 });
    await ok({ op: "add-area", kind: "hallway", name: "Workshop hallway", floor: basement, capacity: 25 });
    const s = await snap();
    assert.deepEqual(s.directory.floors.map((f) => [f.number, f.buildingId]), [[1, "main"], [2, "main"], [3, "main"], [4, annex]]);
    assert.equal(s.state.settings.facilityCapacity[newBath], 2);
    assert.equal(s.state.settings.policies[newBath].enabled, true);
    assert.equal(s.sim.areas.find((a) => a.id === newBath).status, "unknown");
    const x = await cmd(A.student, { type: "request-pass", destinationId: newBath, reason: "Restroom", urgent: true });
    assert.equal(x.status, 200, JSON.stringify(x.data).slice(0, 200));
    const p = (await snap()).state.passes[0];
    if (p.status === "pending") await cmd(A.teacher, { type: "approve", passId: p.id });
    assert.equal((await snap()).state.passes[0].status, "active");
    assert.equal(JSON.stringify((await snap(B.admin)).directory), theirs, "the other school's building is the same");
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM audit_events WHERE school_id = ? AND data_json ->> 'action' = 'building.changed'", A.schoolId)).n, 4);
  });

  test("things that are in use can't disappear", async () => {
    const no = async (body, why) => {
      const x = await change(body);
      assert.equal(x.status, 409, JSON.stringify(x.data));
      assert.match(x.data.error, why);
    };
    await no({ op: "remove-bathroom", id: newBath }, /has a pass/);
    await no({ op: "remove-building", id: annex }, /still has floors/);
    await no({ op: "remove-floor", number: basement }, /still has/);
    await no({ op: "remove-floor", number: 1 }, /still has|teachers/);
    const p = (await snap()).state.passes[0];
    await cmd(A.teacher, { type: "end-pass", passId: p.id });
    const d = (await call(r.devices, { cookie: A.admin, body: { name: "Annex door", facilityIds: [newBath] } })).data;
    assert.ok(d.token);
    await no({ op: "remove-bathroom", id: newBath }, /sensor still counts/);
    await call(r.revokeDevice, { cookie: A.admin, body: { id: d.id } });
  });

  test("a removed bathroom is gone from every list, and older records keep its name", async () => {
    await ok({ op: "remove-bathroom", id: newBath });
    const s = await snap();
    assert.ok(!s.directory.destinations.some((d) => d.id === newBath));
    assert.equal(s.state.settings.policies[newBath], undefined);
    assert.equal(s.sim.facilities[newBath], undefined);
    assert.equal(s.directory.oldPlaces.find((d) => d.id === newBath).name, "Annex all-gender bathroom");
    assert.ok(s.state.passes.some((p) => p.destinationId === newBath));
    assert.equal((await cmd(A.student, { type: "request-pass", destinationId: newBath, reason: "Restroom", urgent: true })).status, 404);
    const area = s.directory.areas.find((a) => a.name === "Workshop hallway").id;
    await ok({ op: "remove-area", id: area });
    await ok({ op: "remove-floor", number: basement });
    await ok({ op: "remove-building", id: annex });
    assert.equal((await change({ op: "remove-building", id: "main" })).status, 409, "a school needs one");
  });

  test("private places can't be areas, whatever they are called", async () => {
    for (const name of ["Girls' restroom entrance", "Locker room", "Boys bathroom", "Changing area", "Shower hall", "Toilets 2F", "Wash-room"]) {
      assert.equal((await change({ op: "add-area", kind: "common", name, floor: 1 })).status, 409, name);
      assert.equal((await change({ op: "change-area", id: "hall-1", name, floor: 1 })).status, 409, name);
    }
    for (const kind of ["bathroom", "restroom", "locker-room", "classroom", ""]) assert.equal((await change({ op: "add-area", kind, name: "Place", floor: 1 })).status, 400, kind);
    assert.equal((await change({ op: "add-area", kind: "hallway", name: "Hallway by the stable", floor: 1 })).status, 200, "ordinary names are fine");
  });

  test("only an administrator, only their own school, and never a demo school", async () => {
    for (const c of [A.student, A.teacher]) assert.equal((await change({ op: "rename-building", id: "main", name: "X" }, c)).status, 403);
    const id = (await change({ op: "add-building", name: "Theirs" }, B.admin)).data.id;
    assert.equal((await change({ op: "rename-building", id, name: "Mine" })).status, 404);
    assert.equal((await change({ op: "add-floor", buildingId: id, name: "X", level: 1 })).status, 404);
    const { seedDemoSchools } = await import("@/server/schools");
    await seedDemoSchools(app.getDb());
    const demo = (await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "admin" } })).cookie;
    assert.equal((await change({ op: "rename-building", id: "main", name: "X" }, demo)).status, 403);
  });

  test("a teacher's floor has to exist", async () => {
    const x = (floor) => call(r.invite, { cookie: A.admin, body: { email: `t${floor}@x.test`, role: "teacher", name: "Tea Cher", title: "Ms.", subject: "Art", room: "Room 9", floor } });
    assert.equal((await x(9)).status, 400);
    const up = Number(await ok({ op: "add-floor", buildingId: "main", name: "Fourth floor", level: 4 }));
    assert.equal((await x(up)).status, 201);
  });
});
