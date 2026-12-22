// Security tests. Most reproduce an attack or a failure that worked before it
// was fixed. docs/security/step-1.md explains those.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
const { routes: r, getDb, sql } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
after(app.cleanup);

const { one, all, run } = sql;
const login = (s, who, password, headers = {}, cookie) => call(r.login, { body: { code: s.code, email: who.includes("@") ? who : s.email(who), password }, headers, cookie });
let n = 0;
const newAddress = () => `198.51.${(n >> 8) & 255}.${n++ & 255}`;
const settingsOf = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot.state.settings;
const lastAudit = async (s) => (await one("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY at DESC, seq DESC LIMIT 1", s.schoolId))?.data_json ?? null;
const auditCount = async (s) => (await one("SELECT count(*) AS n FROM audit_events WHERE school_id = ?", s.schoolId)).n;

describe("change history", () => {
  test("nobody can write their own history entry", async () => {
    const s = await settingsOf(A.teacher);
    const res = await call(r.command, { cookie: A.teacher, body: { type: "update-settings", patch: { classLimits: { ...s.classLimits, [A.teacherId]: 2 } }, audit: { action: "pass.denied", target: "Pass P-9999 · Maya Chen", prev: "FORGED", next: "FORGED" } } });
    assert.equal(res.status, 200);
    const e = await lastAudit(A);
    assert.ok(!JSON.stringify(await all("SELECT data_json FROM audit_events WHERE school_id = ?", A.schoolId)).match(/FORGED|Maya Chen/), JSON.stringify(e));
    assert.equal(e.action, "policy.changed");
    assert.equal(e.target, "Room 101 class limit");
    assert.equal(e.next, "2 at once");
    assert.equal(e.actorRole, "Teacher");
    assert.equal(e.actorId, (await one("SELECT id FROM users WHERE school_id = ? AND email = ?", A.schoolId, A.email("teacher"))).id, "the entry names the account, since names can be the same");
    const seen = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot.state.audit.filter((x) => x.action === "policy.changed");
    assert.ok((await seen(A.admin)).some((x) => x.actorId === e.actorId));
    for (const cookie of [A.teacher, A.student]) {
      const rows = await seen(cookie);
      assert.ok(rows.length && rows.every((x) => !x.actorId), "account IDs are for administrators only");
    }
  });

  test("a settings change is always recorded, even when the request leaves that out", async () => {
    const s = await settingsOf(A.admin);
    const before = await auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { permissions: { ...s.permissions, studentSelfReturn: !s.permissions.studentSelfReturn } } } });
    assert.equal(await auditCount(A), before + 1);
    const e = await lastAudit(A);
    assert.equal(e.action, "permissions.changed");
    assert.equal(e.target, "Students: End their own pass");
    assert.deepEqual([e.prev, e.next], [s.permissions.studentSelfReturn ? "Allowed" : "Not allowed", s.permissions.studentSelfReturn ? "Not allowed" : "Allowed"]);
  });

  test("several changes in one request are each recorded; no change records nothing", async () => {
    const s = await settingsOf(A.admin);
    let before = await auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { classPassLimit: s.classPassLimit + 1, policies: { ...s.policies, nurse: { ...s.policies.nurse, timeLimitMin: s.policies.nurse.timeLimitMin + 1 } } }, reason: "Trying it out" } });
    const added = (await all("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY seq DESC LIMIT ?", A.schoolId, (await auditCount(A)) - before)).map((x) => x.data_json);
    assert.deepEqual(added.map((e) => e.action).sort(), ["destination.updated", "policy.changed"]);
    assert.ok(added.every((e) => e.reason === "Trying it out"));
    before = await auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { classPassLimit: s.classPassLimit + 1 } } });
    assert.equal(await auditCount(A), before);
  });

  test("closing a place and changing its rules in one save records both; editing the closure reason is recorded", async () => {
    const policy = (patch, reason) => call(r.command, { cookie: A.admin, body: { type: "update-policy", destinationId: "library", patch, reason } });
    let before = await auditCount(A);
    assert.equal((await policy({ status: "closed", statusReason: "Water leak", timeLimitMin: 33 }, "Emergency")).status, 200);
    const added = (await all("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY seq DESC LIMIT ?", A.schoolId, (await auditCount(A)) - before)).map((x) => x.data_json);
    assert.deepEqual(added.map((e) => e.action).sort(), ["destination.status", "destination.updated"]);
    assert.match(added.find((e) => e.action === "destination.updated").next, /33 min/);
    before = await auditCount(A);
    await policy({ status: "closed", statusReason: "Being painted" }, "New reason");
    assert.equal(await auditCount(A), before + 1);
    assert.match((await lastAudit(A)).next, /Being painted/);
  });

  test("every setting has a history entry, including ones added later without a description", async () => {
    const { describeSettingsChange } = await import("@/lib/settings-history");
    const s = await settingsOf(A.admin);
    const other = { whenFull: "wait", whenSensorUnreliable: "passes-only", minAccuracy: "high", mode: "urgent-only", approval: "auto", studentOccupancyDetail: "percent", kind: "lunch" };
    const tweak = (v, k) => (other[k] ? (v === other[k] ? "standard" : other[k]) : typeof v === "boolean" ? !v : typeof v === "string" ? `${v} (new)` : (v ?? 0) + 1);
    // Every version of v that differs in exactly one field, however deep.
    const deep = (v, k) =>
      typeof v !== "object" || v === null ? [tweak(v, k)]
      : Array.isArray(v) ? [v.slice(1), ...v.flatMap((x, i) => deep(x).map((y) => v.with(i, y)))]
      : Object.keys(v).flatMap((key) => deep(v[key], key).map((x) => ({ ...v, [key]: x })));
    let checkedFields = 0;
    for (const key of Object.keys(s)) {
      if (key === "policies") continue; // goes through UPDATE_POLICY, tested above
      for (const v of key === "classLimits" ? [{ [A.teacherId]: 5 }] : deep(s[key], key)) {
        const entries = describeSettingsChange(s, { ...s, [key]: v });
        assert.ok(entries.length >= 1, `${key} changed without a history entry`);
        assert.ok(entries.every((e) => e.prev !== e.next && e.target), `${key} to ${JSON.stringify(v).slice(0, 300)}: ${JSON.stringify(entries)}`);
        checkedFields += 1;
      }
    }
    assert.ok(checkedFields > 60, `only ${checkedFields} fields`);
    assert.equal(describeSettingsChange(s, { ...s, somethingNew: { a: 1 } })[0].target, "Setting: somethingNew");
    assert.deepEqual(describeSettingsChange(s, structuredClone(s)), []);
  });

  test("the database refuses to edit history or delete it early, even for its owner", async () => {
    const { id } = await one("SELECT id FROM audit_events WHERE school_id = ? LIMIT 1", A.schoolId);
    await assert.rejects(run("UPDATE audit_events SET actor = 'Someone else' WHERE school_id = ? AND id = ?", A.schoolId, id), /history/i);
    await assert.rejects(run("INSERT INTO audit_events (school_id, id, at, actor, action, target, data_json) VALUES (?, ?, 1, 'x', 'x', 'x', '{}') ON CONFLICT (school_id, id) DO UPDATE SET actor = 'x'", A.schoolId, id), /history/i);
    await assert.rejects(run("DELETE FROM audit_events WHERE school_id = ? AND id = ?", A.schoolId, id), /history/i);
    await assert.rejects(run("TRUNCATE audit_events"), /history/i);
  });

  test("entries older than the school's retention period can still be cleared", async () => {
    const { purgeExpired } = await import("@/server/repo");
    const { inSchool } = await import("@/server/db");
    const settings = await settingsOf(A.admin);
    const old = Date.now() - (settings.privacy.auditRetentionYears * 365 + 2) * 86_400_000;
    await run("INSERT INTO audit_events (school_id, id, at, actor, action, target, data_json) VALUES (?, 'AU-old', ?, 'x', 'settings.changed', 'x', '{}')", A.schoolId, old);
    const kept = await auditCount(A);
    await inSchool(getDb(), A.schoolId, (t) => purgeExpired(t, A.schoolId, settings, Date.now()));
    assert.equal(await auditCount(A), kept - 1, "only the old entry goes");
    assert.equal((await one("SELECT count(*) AS n FROM audit_events WHERE id = 'AU-old'")).n, 0);
  });
});

describe("people, device and sign-in records", () => {
  const log = async (s, who = "admin") => call(r.access, { method: "GET", cookie: s[who] });

  test("inviting, joining, removing, device keys and sign-ins are recorded with who did them", async () => {
    const C = await newSchool(app, "CCC-1");
    await C.invite({ email: "gone@ccc-1.test", role: "student", name: "Gone Soon", grade: 9, teacherId: C.teacherId });
    const inv = (await one("SELECT id FROM invitations WHERE school_id = ? AND email = 'gone@ccc-1.test'", C.schoolId)).id;
    await call(r.revokeInvite, { cookie: C.admin, body: { id: inv } });
    const dev = (await call(r.devices, { cookie: C.admin, body: { name: "Door counter", facilityIds: ["b1-boys"] } })).data;
    await call(r.revokeDevice, { cookie: C.admin, body: { id: dev.id } });
    await login(C, "teacher", "wrong-password", { "x-forwarded-for": "192.0.2.44" });
    await login(C, "teacher", PASSWORD, { "x-forwarded-for": "192.0.2.44" });
    const student = (await one("SELECT id FROM memberships WHERE school_id = ? AND role = 'student'", C.schoolId)).id;
    await call(r.removeMember, { cookie: C.admin, body: { id: student } });
    const res = await log(C);
    assert.equal(res.status, 200);
    const seen = res.data.events.map((e) => e.type);
    for (const t of ["invitation.created", "invitation.revoked", "member.joined", "device.created", "device.revoked", "sign-in.failed", "sign-in.succeeded", "member.removed"]) assert.ok(seen.includes(t), `${t} missing from ${[...new Set(seen)]}`);
    const removed = res.data.events.find((e) => e.type === "member.removed");
    assert.equal(removed.actor, "Admin CCC-1");
    assert.equal(removed.target, "Student CCC-1");
    const failed = res.data.events.find((e) => e.type === "sign-in.failed");
    assert.equal(failed.target, "Teacher CCC-1");
    assert.equal(failed.network, "192.0.2.x", "only the network is kept, not the full address");
    assert.ok(!JSON.stringify(res.data).includes(dev.token) && !JSON.stringify(res.data).includes("wrong-password"));
  });

  test("reaching the limit and signing out are recorded; old entries can be paged", async () => {
    const D = await newSchool(app, "DDD-1");
    for (let i = 0; i < 12; i++) await login(D, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() });
    await call(r.logout, { cookie: D.student });
    const { events } = (await log(D)).data;
    const count = (type, target) => events.filter((e) => e.type === type && e.target === target).length;
    assert.deepEqual([count("sign-in.failed", "Teacher DDD-1"), count("sign-in.blocked", "Teacher DDD-1")], [8, 1]);
    assert.equal(count("sign-out", "Student DDD-1"), 1);
    const older = (await call(r.access, { method: "GET", cookie: D.admin, url: `http://localhost:3000/api/access-log?before=${events.at(-2).id}` })).data;
    assert.deepEqual([older.events.map((e) => e.id), older.more], [[events.at(-1).id], false]);
    assert.equal((await call(r.access, { method: "GET", cookie: D.admin, url: "http://localhost:3000/api/access-log?before=1%20OR%201=1" })).status, 400);
  });

  test("only that school's administrators can read them", async () => {
    assert.equal((await log(A, "teacher")).status, 403);
    assert.equal((await log(A, "student")).status, 403);
    assert.equal((await call(r.access, { method: "GET" })).status, 401);
    const text = JSON.stringify((await log(A)).data);
    assert.ok(text.includes("AAA-1") && !text.includes("BBB-1") && !text.includes("CCC-1"));
  });

  test("text typed in the email box is not kept when it matches no account", async () => {
    await login(A, "my-secret-password-by-mistake@x.test", "whatever", { "x-forwarded-for": newAddress() });
    assert.ok(!JSON.stringify(await all("SELECT * FROM access_events")).includes("my-secret-password"));
  });

  test("the database refuses to edit or delete them early", async () => {
    await assert.rejects(run("UPDATE access_events SET actor = 'x'"), /history/i);
    await assert.rejects(run("DELETE FROM access_events"), /history/i);
  });
});

describe("schools stay separate", () => {
  test("an administrator of one school cannot touch another school's records", async () => {
    await call(r.command, { cookie: B.student, body: { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true } });
    const pass = await one("SELECT id, status FROM passes WHERE school_id = ?", B.schoolId);
    assert.ok(pass, "test needs a real pass in school B");
    await B.invite({ email: "pending@bbb-1.test", role: "admin", name: "Pending Person" });
    const dev = (await call(r.devices, { cookie: B.admin, body: { name: "Door", facilityIds: ["b1-boys"] } })).data;
    const id = async (sql) => (await one(sql, B.schoolId)).id;
    const cmd = (body) => call(r.command, { cookie: A.admin, body });
    const tries = {
      approve: await cmd({ type: "approve", passId: pass.id }),
      deny: await cmd({ type: "deny", passId: pass.id, reason: "x" }),
      end: await cmd({ type: "end-pass", passId: pass.id }),
      verify: await cmd({ type: "verify", passId: pass.id }),
      exception: await cmd({ type: "add-exception", exception: { studentId: B.studentId, kind: "extended-time", extraMinutes: 5, reason: "x", effectiveFrom: 0 } }),
      coverage: await cmd({ type: "set-coverage", teacherId: B.teacherId, substitute: "Zed", reason: "x" }),
      removeMember: await call(r.removeMember, { cookie: A.admin, body: { id: await id("SELECT id FROM memberships WHERE school_id = ? AND role = 'student'") } }),
      revokeInvite: await call(r.revokeInvite, { cookie: A.admin, body: { id: await id("SELECT id FROM invitations WHERE school_id = ? AND accepted_at IS NULL AND revoked_at IS NULL") } }),
      revokeDevice: await call(r.revokeDevice, { cookie: A.admin, body: { id: dev.id } }),
      inviteUnderTheirTeacher: await call(r.invite, { cookie: A.admin, body: { email: "q@aaa-1.test", role: "student", name: "Q Q", grade: 9, teacherId: B.teacherId } }),
    };
    for (const [k, v] of Object.entries(tries)) assert.ok([400, 403, 404].includes(v.status), `${k} returned ${v.status}`);
    assert.equal((await one("SELECT status FROM passes WHERE school_id = ? AND id = ?", B.schoolId, pass.id)).status, pass.status);
    assert.equal((await one("SELECT revoked_at FROM devices WHERE id = ?", dev.id)).revoked_at, null);
  });

  test("a school id in the request is ignored, and no snapshot mentions the other school", async () => {
    await call(r.command, { cookie: A.admin, body: { type: "chat-send", text: "hello from A", schoolId: B.schoolId } });
    assert.equal((await one("SELECT count(*) AS n FROM chat_messages WHERE school_id = ?", B.schoolId)).n, 0);
    for (const who of ["admin", "teacher", "student"]) {
      const text = JSON.stringify((await call(r.state, { method: "GET", cookie: A[who] })).data);
      assert.ok(!text.includes("BBB-1") && !text.includes(B.schoolId), who);
    }
  });

  test("requests for two schools at the same moment never mix", async () => {
    const both = await Promise.all(Array.from({ length: 40 }, (_, i) => call(i % 3 ? r.state : r.command, { ...(i % 3 ? { method: "GET" } : { body: { type: "chat-send", text: `note ${i}` } }), cookie: (i % 2 ? A : B).admin })));
    both.forEach((x, i) => {
      const [mine, other] = i % 2 ? [A, B] : [B, A];
      const text = JSON.stringify(x.data);
      assert.equal(x.status, 200);
      assert.ok(text.includes(mine.schoolId) && !text.includes(other.schoolId) && !text.includes(`${other.code}`), `request ${i}`);
    });
  });
});

describe("sessions and permissions", () => {
  test("someone removed while their request is still arriving cannot finish it", async () => {
    const token = await A.invite({ email: "second@aaa-1.test", role: "admin", name: "Second Admin" });
    const second = (await call(r.accept, { body: { token, name: "Second Admin", password: PASSWORD }, headers: { "x-forwarded-for": newAddress() } })).cookie;
    let release;
    const stream = new ReadableStream({ start: (c) => { release = () => { c.enqueue(new TextEncoder().encode(JSON.stringify({ type: "chat-send", text: "sent after removal" }))); c.close(); }; } });
    const slow = call(r.command, { cookie: second, stream });
    await new Promise((ok) => setTimeout(ok, 20));
    const id = (await one("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'second@aaa-1.test'")).id;
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id } })).status, 200);
    release();
    assert.equal((await slow).status, 401);
    assert.equal((await one("SELECT count(*) AS n FROM chat_messages WHERE data_json::text LIKE '%sent after removal%'")).n, 0);
  });

  test("students and teachers cannot do administrator work", async () => {
    for (const who of ["teacher", "student"]) {
      const cookie = A[who];
      const s = await settingsOf(cookie);
      const tries = [
        call(r.command, { cookie, body: { type: "update-settings", patch: { permissions: { ...s.permissions, teacherEndPasses: true } } } }),
        call(r.command, { cookie, body: { type: "update-policy", destinationId: "nurse", patch: { timeLimitMin: 60 } } }),
        call(r.invite, { cookie, body: { email: "x@aaa-1.test", role: "admin", name: "X Y" } }),
        call(r.members, { method: "GET", cookie }),
        call(r.devices, { method: "GET", cookie }),
        call(r.removeMember, { cookie, body: { id: "m_x" } }),
      ];
      for (const x of await Promise.all(tries)) assert.equal(x.status, 403, who);
    }
  });

  test("in production the session cookie is always HTTPS-only", async () => {
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const res = await call(r.login, { url: "http://pass.school.test/api/auth/login", body: { code: B.code, email: B.email("admin"), password: PASSWORD }, headers: { "x-forwarded-for": newAddress() } });
      assert.equal(res.status, 200);
      for (const c of res.setCookie) assert.match(c, /; Secure/, c.split("=")[0]);
      for (const c of res.setCookie) assert.match(c, /; HttpOnly/);
    } finally {
      process.env.NODE_ENV = env;
    }
  });
});

describe("smaller fixes", () => {
  test("an invitation does not say whether that email already has an account elsewhere", async () => {
    const known = await A.invite({ email: B.email("teacher"), role: "admin", name: "Known Person" });
    const unknown = await A.invite({ email: "never-seen@aaa-1.test", role: "admin", name: "Known Person" });
    const [a, b] = [await call(r.preview, { body: { token: known } }), await call(r.preview, { body: { token: unknown } })];
    assert.deepEqual({ ...a.data, email: "" }, { ...b.data, email: "" });
    const accept = (token, password) => call(r.accept, { body: { token, name: "Known Person", password }, headers: { "x-forwarded-for": newAddress() } });
    for (const password of ["weak", "a-new-password-1"]) {
      const [x, y] = [await accept(known, password), await accept(unknown, password)];
      assert.deepEqual([x.status, x.data], [y.status, y.data]);
    }
  });

  test("unknown fields in pass rules and settings are refused", async () => {
    const s = await settingsOf(A.admin);
    const cmd = (body) => call(r.command, { cookie: A.admin, body });
    assert.equal((await cmd({ type: "update-policy", destinationId: "nurse", patch: { evil: "x" } })).status, 400);
    assert.equal((await cmd({ type: "update-settings", patch: { permissions: { ...s.permissions, evil: true } } })).status, 400);
    assert.equal((await cmd({ type: "update-settings", patch: { policies: { ...s.policies, "not-a-place": s.policies.nurse } } })).status, 400);
    assert.equal((await cmd({ type: "update-settings", patch: { classLimits: { ...s.classLimits, "not-a-teacher": 3 } } })).status, 400);
    assert.ok(!JSON.stringify(await settingsOf(A.admin)).includes("evil"));
  });

  test("text the database can't store is cleaned instead of failing", async () => {
    const res = await call(r.command, { cookie: A.admin, body: { type: "chat-send", text: "half \ud83d emoji and a \u0000 zero" } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.ok(res.data.snapshot.state.chat.some((m) => m.text === "half \ufffd emoji and a  zero"));
    const { toJson } = await import("@/server/db");
    assert.equal(JSON.parse(toJson({ a: "cut \ud83d", b: "\\ud83d stays", c: "\u0000" })).a, "cut \ufffd");
    assert.equal(JSON.parse(toJson({ b: "\\ud83d stays" })).b, "\\ud83d stays");
  });

  test("a damaged cookie means signed out, not a server error", async () => {
    const res = await call(r.session, { method: "GET", cookie: "rp_session=%E0%A4%A" });
    assert.deepEqual([res.status, res.data], [200, { signedIn: false, demoSchools: true }]);
  });

  test("the public health check reveals nothing but its status", async () => {
    assert.deepEqual((await call(r.health, { method: "GET" })).data, { ok: true });
  });

  test("demo schools are off by default in production", async () => {
    const { NODE_ENV, REALPASS_DEMO_SCHOOLS } = process.env;
    const open = (await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "admin" } })).cookie;
    assert.equal((await call(r.state, { method: "GET", cookie: open })).status, 200);
    process.env.NODE_ENV = "production";
    delete process.env.REALPASS_DEMO_SCHOOLS;
    try {
      assert.equal((await call(r.enter, { url: "https://pass.school.test/", body: { code: "RPS-DEMO-1042", role: "admin" } })).status, 404);
      assert.equal((await call(r.state, { method: "GET", cookie: open })).status, 401, "a demo session opened earlier ends too");
    } finally {
      Object.assign(process.env, { NODE_ENV: NODE_ENV ?? "", REALPASS_DEMO_SCHOOLS });
    }
  });
});
