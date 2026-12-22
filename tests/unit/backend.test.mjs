// Backend tests: real route handlers, real SQLite database (a temp file), no
// mocks. Each request goes through the same code a browser request would.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "realpass-test-"));
process.env.DATABASE_PATH = join(dir, "test.db");
process.env.REALPASS_DEMO_SCHOOLS = "on";

const { getDb, openDb, setDb } = await import("@/server/db");
const { createRealSchool } = await import("@/server/schools");
const { facilityViews } = await import("@/lib/engine");
const routes = {
  lookup: await import("../../src/app/api/schools/lookup/route.api.ts"),
  enter: await import("../../src/app/api/demo/enter/route.api.ts"),
  switchRole: await import("../../src/app/api/demo/switch-role/route.api.ts"),
  login: await import("../../src/app/api/auth/login/route.api.ts"),
  logout: await import("../../src/app/api/auth/logout/route.api.ts"),
  state: await import("../../src/app/api/state/route.api.ts"),
  commands: await import("../../src/app/api/commands/route.api.ts"),
  invite: await import("../../src/app/api/invitations/route.api.ts"),
  preview: await import("../../src/app/api/invitations/preview/route.api.ts"),
  accept: await import("../../src/app/api/invitations/accept/route.api.ts"),
  members: await import("../../src/app/api/members/route.api.ts"),
  removeMember: await import("../../src/app/api/members/remove/route.api.ts"),
  devices: await import("../../src/app/api/devices/route.api.ts"),
  hardware: await import("../../src/app/api/hardware/occupancy/route.api.ts"),
  health: await import("../../src/app/api/health/route.api.ts"),
};

/* ------------------------------ helpers ------------------------------ */

async function call(handler, { method = "POST", path = "/api/x", body, cookie, headers = {}, sameSite = true } = {}) {
  const h = { host: "localhost:3000", ...headers };
  if (method !== "GET") h["content-type"] = "application/json";
  if (sameSite && method !== "GET") h["x-realpass"] = "1";
  if (cookie) h.cookie = cookie;
  const req = new Request(`http://localhost:3000${path}`, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const res = await handler(req);
  const text = await res.text();
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data: text ? JSON.parse(text) : null, cookie: setCookie ? setCookie.split(";")[0] : null };
}

async function enterDemo(code, role) {
  const r = await call(routes.enter.POST, { body: { code, role } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.cookie?.startsWith("rp_session="));
  return r.cookie;
}

const getState = async (cookie) => {
  const r = await call(routes.state.GET, { method: "GET", cookie });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.snapshot;
};
const command = (cookie, body) => call(routes.commands.POST, { body, cookie });

after(() => rmSync(dir, { recursive: true, force: true }));

/* -------------------------------- tests -------------------------------- */

/** An Etc/GMT zone where it is about 10 AM on a weekday right now. */
function midMorningZone() {
  const now = new Date();
  for (let n = -14; n <= 12; n++) {
    const zone = `Etc/GMT${n >= 0 ? "+" : "-"}${Math.abs(n)}`;
    const local = new Date(now.getTime() - n * 3600_000);
    const day = local.getUTCDay();
    const h = local.getUTCHours();
    if (h >= 9 && h <= 12 && day >= 1 && day <= 5) return zone;
  }
  return "America/New_York";
}

describe("database and demo schools", () => {
  test("migrations run and the health check opens the database", async () => {
    const r = await call(routes.health.GET, { method: "GET" });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    const tables = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    for (const t of ["schools", "users", "memberships", "sessions", "invitations", "passes", "alerts", "announcements", "audit_events", "occupancy_events", "devices"]) assert.ok(tables.includes(t), t);
  });

  test("the three demo codes identify three demo schools; unknown codes do not", async () => {
    const names = new Set();
    for (const code of ["RPS-DEMO-1042", "RPS-DEMO-2085", "RPS-DEMO-3016"]) {
      const r = await call(routes.lookup.GET, { method: "GET", path: `/api/schools/lookup?code=${code}` });
      assert.equal(r.status, 200);
      assert.equal(r.data.demo, true);
      names.add(r.data.name);
    }
    assert.equal(names.size, 3);
    assert.equal((await call(routes.lookup.GET, { method: "GET", path: "/api/schools/lookup?code=NOPE-0000" })).status, 404);
  });

  test("each demo code opens its own school with its own people and rules", async () => {
    const seen = [];
    for (const code of ["RPS-DEMO-1042", "RPS-DEMO-2085", "RPS-DEMO-3016"]) {
      const snap = await getState(await enterDemo(code, "admin"));
      assert.equal(snap.session.schoolCode, code);
      assert.equal(snap.session.demo, true);
      assert.equal(snap.state.schoolId, code.toLowerCase());
      seen.push({ code, name: snap.session.schoolName, teacher: snap.directory.teachers[0].displayName, limit: snap.state.settings.policies["b1-boys"].timeLimitMin, students: snap.directory.students.map((s) => `${s.firstName} ${s.lastName}`) });
    }
    assert.equal(new Set(seen.map((s) => s.name)).size, 3);
    assert.equal(new Set(seen.map((s) => s.teacher)).size, 3);
    assert.deepEqual(seen.map((s) => s.limit), [8, 6, 10]);
    // No student name appears in two schools.
    const all = seen.flatMap((s) => s.students);
    assert.equal(new Set(all).size, all.length);
  });
});

describe("school isolation", () => {
  test("a pass requested in one demo school never appears in another", async () => {
    const student = await enterDemo("RPS-DEMO-3016", "student");
    const before = await getState(student);
    const mine = before.state.passes.find((p) => p.studentId === before.directory.personas.studentId && (p.status === "active" || p.status === "pending"));
    if (mine) await command(student, mine.status === "pending" ? { type: "cancel", passId: mine.id } : { type: "return", passId: mine.id });
    const r = await command(student, { type: "request-pass", destinationId: "library", reason: "Research for classwork" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const created = r.data.snapshot.state.passes.filter((p) => p.studentId === before.directory.personas.studentId).at(-1);
    assert.ok(created);
    const otherAdmin = await getState(await enterDemo("RPS-DEMO-1042", "admin"));
    const otherNames = new Set(otherAdmin.directory.students.map((s) => s.firstName));
    const studentRecord = before.directory.students.find((s) => s.id === before.directory.personas.studentId);
    assert.ok(!otherNames.has(studentRecord.firstName), "other school must not list this student");
    const leak = otherAdmin.state.passes.find((p) => p.id === created.id && p.requestedAt === created.requestedAt && p.reason === created.reason);
    assert.equal(leak, undefined);
    // Every record the database returns for a school carries that school's id.
    const db = getDb();
    const foreign = db.prepare("SELECT COUNT(*) AS n FROM passes WHERE school_id = ? AND json_extract(data_json, '$.requestedAt') = ? AND json_extract(data_json, '$.reason') = ?").get("rps-demo-1042", created.requestedAt, created.reason);
    assert.equal(foreign.n, 0);
  });

  test("settings changed in one school do not change another", async () => {
    const a = await enterDemo("RPS-DEMO-2085", "admin");
    const r = await command(a, { type: "update-settings", patch: { classPassLimit: 4 }, audit: { action: "policy.changed", target: "Class limit", prev: "2", next: "4" } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.snapshot.state.settings.classPassLimit, 4);
    const other = await getState(await enterDemo("RPS-DEMO-1042", "admin"));
    assert.equal(other.state.settings.classPassLimit, 3);
  });

  test("demo access never opens a real school", async () => {
    createRealSchool(getDb(), { name: "Isolation Test High", code: "ISO-100", timezone: "America/Chicago", adminEmail: "iso-admin@example.org" });
    const r = await call(routes.enter.POST, { body: { code: "ISO-100", role: "admin" } });
    assert.equal(r.status, 403);
    assert.equal(r.cookie, null);
    const login = await call(routes.login.POST, { body: { code: "RPS-DEMO-1042", email: "x@example.org", password: "whatever123" } });
    assert.equal(login.status, 400);
  });
});

describe("request protection and validation", () => {
  test("state-changing requests need the same-site header and a matching origin", async () => {
    const cookie = await enterDemo("RPS-DEMO-1042", "admin");
    assert.equal((await call(routes.commands.POST, { cookie, body: { type: "visit", key: "x" }, sameSite: false })).status, 403);
    assert.equal((await call(routes.commands.POST, { cookie, body: { type: "visit", key: "x" }, headers: { origin: "https://evil.example" } })).status, 403);
    assert.equal((await call(routes.commands.POST, { cookie, body: { type: "visit", key: "x" }, headers: { origin: "http://localhost:3000" } })).status, 200);
  });

  test("no session means no records", async () => {
    assert.equal((await call(routes.state.GET, { method: "GET" })).status, 401);
    assert.equal((await call(routes.state.GET, { method: "GET", cookie: "rp_session=forged-token-value" })).status, 401);
  });

  test("bad input is rejected with a clear message", async () => {
    const admin = await enterDemo("RPS-DEMO-1042", "admin");
    const bad = await command(admin, { type: "update-settings", patch: { busyThresholdPct: 90, congestedThresholdPct: 80 } });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /congested/i);
    assert.equal((await command(admin, { type: "update-settings", patch: { isAdmin: true } })).status, 400);
    assert.equal((await command(admin, { type: "launch-rockets" })).status, 400);
    assert.equal((await command(admin, { type: "extend", passId: "P-1", minutes: 500 })).status, 400);
    assert.equal((await call(routes.commands.POST, { cookie: admin, body: "{not json" })).status, 400);
    assert.equal((await call(routes.commands.POST, { cookie: admin, body: JSON.stringify({ type: "chat-send", text: "x".repeat(70_000) }) })).status, 413);
    assert.equal((await command(admin, { type: "update-policy", destinationId: "b1-boys", patch: { timeLimitMin: -3 } })).status, 400);
  });
});

describe("role permissions", () => {
  test("students cannot do staff work and only see their own records", async () => {
    const student = await enterDemo("RPS-DEMO-1042", "student");
    const snap = await getState(student);
    const pendingOther = snap.state.passes.find((p) => p.studentId === "anonymous");
    assert.equal((await command(student, { type: "approve", passId: pendingOther?.id ?? "P-1001" })).status, 403);
    assert.equal((await command(student, { type: "update-policy", destinationId: "b1-boys", patch: { timeLimitMin: 30 } })).status, 403);
    assert.equal((await command(student, { type: "chat-send", text: "hi" })).status, 403);
    assert.deepEqual(snap.state.alerts, []);
    assert.deepEqual(snap.state.chat, []);
    assert.equal(snap.directory.students.length, 1);
    for (const p of snap.state.passes) {
      if (p.studentId !== snap.directory.personas.studentId) {
        assert.equal(p.studentId, "anonymous");
        assert.equal(p.reason, "");
      }
    }
    assert.ok(snap.state.audit.every((e) => !e.studentId));
  });

  test("in a demo school anyone may adjust the simulation, but not the school's rules", async () => {
    const student = await enterDemo("RPS-DEMO-2085", "student");
    const sim = await command(student, { type: "update-settings", patch: { backgroundActivity: false } });
    assert.equal(sim.status, 200, JSON.stringify(sim.data));
    assert.equal((await command(student, { type: "update-settings", patch: { pendingExpiryMinutes: 15 } })).status, 403);
    assert.equal((await command(student, { type: "update-settings", patch: { backgroundActivity: true, pendingExpiryMinutes: 15 } })).status, 403);
    const teacher = await enterDemo("RPS-DEMO-2085", "teacher");
    assert.equal((await command(teacher, { type: "update-settings", patch: { autoDecideSeconds: 0 } })).status, 200);
    assert.equal((await command(teacher, { type: "update-settings", patch: { classPassLimit: 5 } })).status, 403);
    await command(student, { type: "update-settings", patch: { backgroundActivity: true } });
  });

  test("hallway camera watch areas reach administrators only; only they set the lingering limit", async () => {
    const admin = await enterDemo("RPS-DEMO-3016", "admin");
    const snap = await getState(admin);
    assert.equal(Object.keys(snap.sim.zones).length, 12);
    assert.equal(snap.directory.zones[1].name, "Under the harbor stairwell");
    const linger = snap.state.alerts.find((a) => a.type === "area-lingering" && a.status !== "resolved");
    assert.ok(linger, "the demo opens with people staying under a stairwell during class");
    assert.match(linger.detail, /under the harbor stairwell/);
    for (const role of ["teacher", "student"]) {
      const cookie = await enterDemo("RPS-DEMO-3016", role);
      const s = await getState(cookie);
      assert.equal(s.sim.zones, null, `${role} gets no camera data`);
      assert.ok(!s.state.alerts.some((a) => a.type === "area-lingering"));
      assert.equal((await command(cookie, { type: "update-settings", patch: { lingerMinutes: 10 } })).status, 403);
    }
    assert.equal((await command(admin, { type: "update-settings", patch: { lingerMinutes: 1 } })).status, 400);
    const ok = await command(admin, { type: "update-settings", patch: { lingerMinutes: 10 } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.snapshot.state.settings.lingerMinutes, 10);
    await command(admin, { type: "update-settings", patch: { lingerMinutes: 5 } });
  });

  test("teachers act on their own class only and cannot change school policy", async () => {
    const teacher = await enterDemo("RPS-DEMO-1042", "teacher");
    const snap = await getState(teacher);
    const mine = snap.directory.personas.teacherId;
    assert.equal((await command(teacher, { type: "update-policy", destinationId: "b1-boys", patch: { timeLimitMin: 30 } })).status, 403);
    const other = snap.state.passes.find((p) => p.teacherId !== mine);
    if (other) {
      assert.equal((await command(teacher, { type: "end-pass", passId: other.id })).status, 403);
      assert.equal(other.reason, "", "other classes' reasons are hidden from teachers");
    }
    assert.equal((await command(teacher, { type: "update-settings", patch: { classLimits: { [mine]: 2 } } })).status, 200);
    assert.equal((await command(teacher, { type: "update-settings", patch: { classLimits: { "t-raman": 9 } } })).status, 403);
    assert.equal((await command(teacher, { type: "update-settings", patch: { maxSchoolwidePasses: 99 } })).status, 403);
    assert.ok(snap.state.alerts.every((a) => a.scope === "class" && a.teacherId === mine));
    assert.equal((await command(teacher, { type: "set-coverage", teacherId: "t-raman", substitute: "Ms. Diaz", reason: "test" })).status, 403);
  });

  test("administrators can change bathroom rules, and the change is in the history", async () => {
    const admin = await enterDemo("RPS-DEMO-1042", "admin");
    const r = await command(admin, { type: "update-policy", destinationId: "b2-boys", patch: { timeLimitMin: 5, status: "closed", statusReason: "Plumbing repair" }, reason: "Test change" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = r.data.snapshot.state;
    assert.equal(s.settings.policies["b2-boys"].timeLimitMin, 5);
    assert.equal(s.settings.policies["b2-boys"].status, "closed");
    assert.ok(s.audit.some((e) => e.destinationId === "b2-boys"));
    // A student cannot request the closed bathroom.
    const student = await enterDemo("RPS-DEMO-1042", "student");
    const st = await getState(student);
    const open = st.state.passes.find((p) => p.studentId === st.directory.personas.studentId && (p.status === "active" || p.status === "pending"));
    if (open) await command(student, open.status === "pending" ? { type: "cancel", passId: open.id } : { type: "return", passId: open.id });
    const blocked = await command(student, { type: "request-pass", destinationId: "b2-boys", reason: "Restroom break" });
    assert.equal(blocked.status, 409);
    assert.match(blocked.data.error, /closed/i);
    await command(admin, { type: "update-policy", destinationId: "b2-boys", patch: { timeLimitMin: 8, status: "available", statusReason: undefined } });
  });
});

describe("passes, approvals, returns and alerts", () => {
  test("teacher-approved school: request, approve, return, confirm", async () => {
    const student = await enterDemo("RPS-DEMO-3016", "student");
    const teacher = await enterDemo("RPS-DEMO-3016", "teacher");
    let st = await getState(student);
    const me = st.directory.personas.studentId;
    const open = st.state.passes.find((p) => p.studentId === me && (p.status === "active" || p.status === "pending"));
    if (open) await command(student, open.status === "pending" ? { type: "cancel", passId: open.id } : { type: "return", passId: open.id });
    const req = await command(student, { type: "request-pass", destinationId: "b1-boys", reason: "Restroom break" });
    assert.equal(req.status, 200, JSON.stringify(req.data));
    const pass = req.data.snapshot.state.passes.filter((p) => p.studentId === me).at(-1);
    assert.equal(pass.status, "pending", "automatic approval is off at Harbor Point, so a teacher decides");
    assert.equal((await command(student, { type: "request-pass", destinationId: "library", reason: "Research for classwork" })).status, 409, "one pass at a time");
    const ap = await command(teacher, { type: "approve", passId: pass.id });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    assert.equal(ap.data.snapshot.state.passes.find((p) => p.id === pass.id).status, "active");
    assert.equal((await command(teacher, { type: "approve", passId: pass.id })).status, 409);
    const back = await command(student, { type: "return", passId: pass.id });
    assert.equal(back.status, 200);
    const returned = back.data.snapshot.state.passes.find((p) => p.id === pass.id);
    assert.equal(returned.status, "returned");
    assert.equal(returned.returnVerified, false);
    const ok = await command(teacher, { type: "verify", passId: pass.id });
    assert.equal(ok.data.snapshot.state.passes.find((p) => p.id === pass.id).returnVerified, true);
  });

  test("occupancy rules: a full bathroom asks the student to wait where the school chose that", async () => {
    const admin = await enterDemo("RPS-DEMO-2085", "admin");
    const snap = await getState(admin);
    const now = snap.serverNow + snap.state.clockOffset;
    const views = facilityViews(snap.state, snap.sim, now);
    const trusted = Object.values(views).find((v) => v.confidence.level === "high" || v.confidence.level === "medium");
    if (!trusted) return; // sensors happen to be unreliable right now: covered by unit tests
    const capacity = { ...snap.state.settings.facilityCapacity, [trusted.id]: 0 };
    assert.equal((await command(admin, { type: "update-settings", patch: { facilityCapacity: capacity } })).status, 200);
    const student = await enterDemo("RPS-DEMO-2085", "student");
    const st = await getState(student);
    const open = st.state.passes.find((p) => p.studentId === st.directory.personas.studentId && (p.status === "active" || p.status === "pending"));
    if (open) await command(student, open.status === "pending" ? { type: "cancel", passId: open.id } : { type: "return", passId: open.id });
    const r = await command(student, { type: "request-pass", destinationId: trusted.id, reason: "Restroom break" });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /full/i);
    await command(admin, { type: "update-settings", patch: { facilityCapacity: snap.state.settings.facilityCapacity } });
  });

  test("alerts: administrators can work them, teachers only their class's", async () => {
    const admin = await enterDemo("RPS-DEMO-1042", "admin");
    const snap = await getState(admin);
    const alert = snap.state.alerts.find((a) => a.status === "open" && a.scope === "admin");
    assert.ok(alert, "seeded demo has an open admin alert");
    const r = await command(admin, { type: "alert", alertId: alert.id, op: "acknowledge" });
    assert.equal(r.status, 200);
    assert.equal(r.data.snapshot.state.alerts.find((a) => a.id === alert.id).status, "acknowledged");
    const teacher = await enterDemo("RPS-DEMO-1042", "teacher");
    assert.equal((await command(teacher, { type: "alert", alertId: alert.id, op: "resolve", note: "x" })).status, 403);
    // Anonymous alerts never name a student.
    for (const a of snap.state.alerts.filter((x) => x.source === "anonymous-sensors")) {
      for (const s of snap.directory.students) assert.ok(!`${a.title} ${a.detail} ${a.why ?? ""}`.includes(`${s.firstName} ${s.lastName}`));
    }
  });
});

describe("demo controls", () => {
  test("role switching stays inside the same demo school", async () => {
    const student = await enterDemo("RPS-DEMO-2085", "student");
    const r = await call(routes.switchRole.POST, { cookie: student, body: { role: "admin" } });
    assert.equal(r.status, 200);
    assert.equal(r.data.snapshot.session.role, "admin");
    assert.equal(r.data.snapshot.session.schoolCode, "RPS-DEMO-2085");
    // The same session continues as the admin, so requests already in flight stay signed in.
    const again = await call(routes.state.GET, { method: "GET", cookie: student });
    assert.equal(again.status, 200);
    assert.equal(again.data.snapshot.session.role, "admin");
    assert.equal(again.data.snapshot.session.schoolCode, "RPS-DEMO-2085");
  });

  test("pause, resume and reset", async () => {
    const admin = await enterDemo("RPS-DEMO-1042", "admin");
    assert.equal((await command(admin, { type: "set-paused", paused: true })).data.snapshot.state.settings.simulationPaused, true);
    assert.equal((await command(admin, { type: "set-paused", paused: false })).data.snapshot.state.settings.simulationPaused, false);
    await command(admin, { type: "chat-send", text: "before reset marker" });
    const reset = await command(admin, { type: "reset-demo" });
    assert.equal(reset.status, 200);
    assert.ok(!reset.data.snapshot.state.chat.some((m) => m.text === "before reset marker"));
  });
});

describe("persistence", () => {
  test("records and sessions survive a server restart", async () => {
    const admin = await enterDemo("RPS-DEMO-1042", "admin");
    await command(admin, { type: "chat-send", text: "persistence marker 42" });
    // Simulate a restart: a brand-new connection to the same database file and an empty cache.
    globalThis.__realpassCache?.clear();
    setDb(openDb(process.env.DATABASE_PATH_REAL ?? join(dir, "test.db")), join(dir, "test.db"));
    const snap = await getState(admin);
    assert.ok(snap.state.chat.some((m) => m.text === "persistence marker 42"));
  });
});

describe("real schools: invitations, sign-in, roles, hardware", () => {
  let adminCookie;
  let teacherId;
  test("first administrator joins through the one-time invitation", async () => {
    // A real school runs on the real clock. Pick a zone where it is mid-morning on a
    // school day so pass rules (dismissal, after hours, weekends) don't change the outcome.
    const { inviteToken } = createRealSchool(getDb(), { name: "Lakeside Pilot High", code: "LPH-2027", timezone: midMorningZone(), adminEmail: "principal@lakeside.example" });
    const p = await call(routes.preview.POST, { body: { token: inviteToken } });
    assert.equal(p.status, 200);
    assert.equal(p.data.role, "admin");
    assert.equal((await call(routes.accept.POST, { body: { token: inviteToken, name: "Pat Rivera", password: "short" } })).status, 400);
    const ok = await call(routes.accept.POST, { body: { token: inviteToken, name: "Pat Rivera", password: "correct horse 42" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    adminCookie = ok.cookie;
    assert.equal((await call(routes.accept.POST, { body: { token: inviteToken, name: "Pat Rivera", password: "correct horse 42" } })).status, 410, "invitations work once");
    const snap = await getState(adminCookie);
    assert.equal(snap.session.demo, false);
    assert.equal(snap.session.canSwitchRole, false);
    assert.equal(snap.sim.mode, "hardware");
    assert.equal(snap.state.passes.length, 0, "a real school starts with no invented records");
    assert.equal(snap.state.chat.length, 0);
  });

  test("password sign-in works and wrong passwords do not", async () => {
    assert.equal((await call(routes.login.POST, { body: { code: "LPH-2027", email: "principal@lakeside.example", password: "wrong password 1" } })).status, 401);
    assert.equal((await call(routes.login.POST, { body: { code: "LPH-2027", email: "nobody@lakeside.example", password: "correct horse 42" } })).status, 401);
    assert.equal((await call(routes.login.POST, { body: { code: "ISO-100", email: "principal@lakeside.example", password: "correct horse 42" } })).status, 401, "a person is only a member of their own school");
    const r = await call(routes.login.POST, { body: { code: "lph-2027", email: "Principal@Lakeside.example", password: "correct horse 42" } });
    assert.equal(r.status, 200);
    adminCookie = r.cookie;
  });

  test("simulation controls and role switching do not exist in real schools", async () => {
    assert.equal((await command(adminCookie, { type: "set-paused", paused: true })).status, 403);
    assert.equal((await command(adminCookie, { type: "reset-demo" })).status, 403);
    assert.equal((await command(adminCookie, { type: "update-settings", patch: { backgroundActivity: true } })).status, 403);
    assert.equal((await call(routes.switchRole.POST, { cookie: adminCookie, body: { role: "student" } })).status, 403);
  });

  let teacherCookie;
  let studentCookie;
  test("administrator invites a teacher and a student; each gets only their role", async () => {
    const ti = await call(routes.invite.POST, { cookie: adminCookie, body: { email: "teacher@lakeside.example", role: "teacher", name: "Jamie Cole", title: "Mx.", subject: "Chemistry", room: "Room 201", floor: 2 } });
    assert.equal(ti.status, 201, JSON.stringify(ti.data));
    const ta = await call(routes.accept.POST, { body: { token: ti.data.token, password: "teacher pass 77" } });
    assert.equal(ta.status, 200, JSON.stringify(ta.data));
    teacherCookie = ta.cookie;
    const tsnap = await getState(teacherCookie);
    teacherId = tsnap.directory.personas.teacherId;
    assert.ok(teacherId);
    assert.equal(tsnap.session.role, "teacher");

    const si = await call(routes.invite.POST, { cookie: adminCookie, body: { email: "student@lakeside.example", role: "student", name: "Riley Shore", grade: 10, teacherId } });
    assert.equal(si.status, 201, JSON.stringify(si.data));
    const sa = await call(routes.accept.POST, { body: { token: si.data.token, password: "student pass 88" } });
    studentCookie = sa.cookie;
    const ssnap = await getState(studentCookie);
    assert.equal(ssnap.session.role, "student");
    assert.equal(ssnap.directory.students.length, 1);
    assert.equal((await call(routes.invite.POST, { cookie: teacherCookie, body: { email: "x@lakeside.example", role: "admin", name: "Nope Nope" } })).status, 403, "teachers cannot invite");
    assert.equal((await call(routes.members.GET, { method: "GET", cookie: studentCookie })).status, 403);
    const members = await call(routes.members.GET, { method: "GET", cookie: adminCookie });
    assert.equal(members.data.members.length, 3);
  });

  test("with no sensor connected, bathroom requests go to the teacher (never assumed empty)", async () => {
    // The default rules hold routine passes for the first minutes of class, and after
    // dismissal. Here those rules would make the result depend on when the test runs.
    const rules = structuredClone((await getState(adminCookie)).state.settings.periodRules);
    for (const k of Object.keys(rules)) Object.assign(rules[k], { mode: "standard", noPassFirstMin: 0 });
    assert.equal((await command(adminCookie, { type: "update-settings", patch: { periodRules: rules } })).status, 200);
    const r = await command(studentCookie, { type: "request-pass", destinationId: "b1-girls", reason: "Restroom break" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const pass = r.data.snapshot.state.passes.at(-1);
    assert.equal(pass.status, "pending");
    assert.match(pass.autoNote ?? "", /sensor data|won't assume/i);
    const ap = await command(teacherCookie, { type: "approve", passId: pass.id });
    assert.equal(ap.data.snapshot.state.passes.find((p) => p.id === pass.id).status, "active");
    await command(studentCookie, { type: "return", passId: pass.id });
    // Nothing simulated happens in a real school.
    const later = await getState(adminCookie);
    assert.equal(later.state.passes.length, 1);
    assert.ok(later.state.chat.every((m) => !m.simulated));
  });

  test("approved hardware reports anonymous counts; nothing else is accepted", async () => {
    const d = await call(routes.devices.POST, { cookie: adminCookie, body: { name: "1F girls door counter", facilityIds: ["b1-girls"] } });
    assert.equal(d.status, 201, JSON.stringify(d.data));
    const token = d.data.token;
    const now = Date.now();
    const ok = await call(routes.hardware.POST, { sameSite: false, headers: { authorization: `Bearer ${token}` }, body: { facilityId: "b1-girls", events: [{ direction: "entry", at: now - 2000 }, { direction: "entry", at: now - 1000 }, { direction: "exit", at: now }] } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.accepted, 3);
    const snap = await getState(adminCookie);
    assert.equal(snap.sim.facilities["b1-girls"].occupancy, 1);
    assert.equal((await call(routes.hardware.POST, { sameSite: false, headers: { authorization: `Bearer ${token}` }, body: { facilityId: "b2-boys", events: [{ direction: "entry" }] } })).status, 403);
    assert.equal((await call(routes.hardware.POST, { sameSite: false, headers: { authorization: "Bearer rpd_fake" }, body: { facilityId: "b1-girls", events: [{ direction: "entry" }] } })).status, 401);
    assert.equal((await call(routes.hardware.POST, { sameSite: false, headers: { authorization: `Bearer ${token}` }, body: { facilityId: "b1-girls", events: [{ direction: "entry", at: now - 3_600_000 }] } })).status, 400);
    const demoAdmin = await enterDemo("RPS-DEMO-1042", "admin");
    assert.equal((await call(routes.devices.POST, { cookie: demoAdmin, body: { name: "x", facilityIds: ["b1-girls"] } })).status, 403);
  });

  test("removed members lose access immediately", async () => {
    const members = (await call(routes.members.GET, { method: "GET", cookie: adminCookie })).data.members;
    const student = members.find((m) => m.role === "student");
    assert.equal((await call(routes.removeMember.POST, { cookie: adminCookie, body: { id: student.id } })).status, 200);
    assert.equal((await call(routes.state.GET, { method: "GET", cookie: studentCookie })).status, 401);
    const self = members.find((m) => m.isYou);
    assert.equal((await call(routes.removeMember.POST, { cookie: adminCookie, body: { id: self.id } })).status, 400);
  });

  test("sign-out ends the session", async () => {
    await call(routes.logout.POST, { cookie: teacherCookie });
    assert.equal((await call(routes.state.GET, { method: "GET", cookie: teacherCookie })).status, 401);
  });

  test("repeated wrong passwords are throttled", async () => {
    let last;
    for (let i = 0; i < 10; i++) last = await call(routes.login.POST, { body: { code: "LPH-2027", email: "throttle@lakeside.example", password: `wrong ${i} pass` } });
    assert.equal(last.status, 429);
  });
});

before(() => {
  getDb();
});
