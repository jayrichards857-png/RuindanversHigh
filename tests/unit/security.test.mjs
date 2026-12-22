// Security tests for the Step 1 fixes. Each one reproduces an attack or a
// failure that worked before the fix. docs/security/step-1.md explains them.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
const { routes: r, getDb } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
after(app.cleanup);

const one = (sql, ...a) => getDb().prepare(sql).get(...a);
const all = (sql, ...a) => getDb().prepare(sql).all(...a);
const login = (s, who, password, headers = {}, cookie) => call(r.login, { body: { code: s.code, email: who.includes("@") ? who : s.email(who), password }, headers, cookie });
let n = 0;
const newAddress = () => `198.51.${(n >> 8) & 255}.${n++ & 255}`;
const settingsOf = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot.state.settings;
const lastAudit = (s) => { const e = one("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY at DESC, rowid DESC LIMIT 1", s.schoolId); return e ? JSON.parse(e.data_json) : null; };
const auditCount = (s) => one("SELECT count(*) AS n FROM audit_events WHERE school_id = ?", s.schoolId).n;
// A browser the teacher signed in with earlier (separate from the A.teacher session used below).
const usedBefore = (await login(A, "teacher", PASSWORD, { "x-forwarded-for": newAddress() })).cookie;
const checked = (statuses) => statuses.filter((x) => x !== 429).length;

describe("password guessing", () => {
  test("changing the X-Forwarded-For address does not buy more guesses", async () => {
    const s = [];
    for (let i = 0; i < 30; i++) s.push((await login(A, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() })).status);
    assert.ok(checked(s) <= 8, `${checked(s)} of 30 guesses were checked`);
  });

  test("the account owner can still sign in from a browser they have used before", async () => {
    const ok = await login(A, "teacher", PASSWORD, { "x-forwarded-for": newAddress() }, usedBefore);
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  });

  test("a browser the account has used before is limited too", async () => {
    const s = [];
    const ownerBrowser = usedBefore;
    for (let i = 0; i < 12; i++) s.push((await login(A, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() }, ownerBrowser)).status);
    assert.ok(checked(s) <= 8, `${checked(s)} of 12 guesses were checked`);
  });

  test("an email with no account is limited the same way, with the same messages", async () => {
    const seen = [];
    for (let i = 0; i < 10; i++) seen.push(await login(B, "nobody@bbb-1.test", `wrong-${i}`, { "x-forwarded-for": newAddress() }));
    const real = [];
    for (let i = 0; i < 10; i++) real.push(await login(B, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() }));
    assert.deepEqual(seen.map((x) => [x.status, x.data.error]), real.map((x) => [x.status, x.data.error]));
    assert.equal(seen.at(-1).status, 429);
  });

  test("an invitation cannot be used to guess the password of an existing account", async () => {
    const token = await B.invite({ email: A.email("student"), role: "student", name: "Same Person", grade: 9, teacherId: B.teacherId });
    const s = [];
    for (let i = 0; i < 30; i++) s.push((await call(r.accept, { body: { token, name: "Same Person", password: `wrong-guess-${i}` }, headers: { "x-forwarded-for": newAddress() } })).status);
    assert.ok(checked(s) <= 8, `${checked(s)} of 30 guesses were checked`);
  });

  test("one address trying many accounts is stopped, but never people on browsers they have used before", async () => {
    const { LIMITS } = await import("@/server/limits");
    assert.ok(LIMITS.address.max >= 200, "a school network must be able to make ordinary mistakes");
    const from = { "x-forwarded-for": "203.0.113.50" };
    getDb().exec("DELETE FROM rate_limits"); // earlier tests used up some of these accounts' attempts
    const first = await login(B, "teacher", PASSWORD, from);
    assert.equal(first.status, 200);
    const teacher = first.cookie;
    const s = [];
    for (let i = 0; i < 20; i++) {
      s.push((await login(B, `person${i}@bbb-1.test`, "Password123", from)).status);
      if (i === 9) getDb().prepare("UPDATE rate_limits SET count = ? WHERE key LIKE 'address:%' AND count = 10").run(LIMITS.address.max - 5); // skip ahead
    }
    assert.equal(checked(s), 15);
    assert.equal((await login(B, "admin", PASSWORD, from)).status, 429, "a browser never used before is limited");
    assert.equal((await login(B, "teacher", PASSWORD, from, teacher)).status, 200);
    getDb().exec("DELETE FROM rate_limits WHERE key LIKE 'address:%'");
  });

  test("a limit ends after its 15 minutes", async () => {
    getDb().exec("DELETE FROM rate_limits");
    for (let i = 0; i < 8; i++) await login(B, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() });
    const blocked = await login(B, "teacher", PASSWORD, { "x-forwarded-for": newAddress() });
    assert.equal(blocked.status, 429, "the account is at its limit");
    const until = Number(blocked.headers.get("retry-after"));
    assert.ok(until > 0 && until <= 15 * 60, `Retry-After ${until}`);
    getDb().exec("UPDATE rate_limits SET window_start = window_start - 15 * 60000");
    assert.equal((await login(B, "teacher", PASSWORD, { "x-forwarded-for": newAddress() })).status, 200);
  });
});

describe("a school joining together", () => {
  test("60 invited students can join from one school network", async () => {
    const s = [];
    for (let i = 0; i < 60; i++) {
      const token = await B.invite({ email: `kid${i}@bbb-1.test`, role: "student", name: `New Kid${i}`, grade: 9, teacherId: B.teacherId });
      s.push((await call(r.accept, { body: { token, name: `New Kid${i}`, password: PASSWORD }, headers: { "x-forwarded-for": "203.0.113.9" } })).status);
    }
    assert.equal(s.filter((x) => x === 200).length, 60, `${s.filter((x) => x === 200).length} of 60 joined`);
  });

  test("typing a weak password does not use up anyone's attempts", async () => {
    const token = await B.invite({ email: "slow@bbb-1.test", role: "student", name: "Slow Typer", grade: 9, teacherId: B.teacherId });
    for (let i = 0; i < 12; i++) assert.equal((await call(r.accept, { body: { token, name: "Slow Typer", password: "short" }, headers: { "x-forwarded-for": "203.0.113.9" } })).status, 400);
    assert.equal((await call(r.accept, { body: { token, name: "Slow Typer", password: PASSWORD }, headers: { "x-forwarded-for": "203.0.113.9" } })).status, 200);
  });

  test("made-up invitation links are limited, and real ones still work from that network", async () => {
    const s = [];
    for (let i = 0; i < 40; i++) s.push((await call(r.accept, { body: { token: `made-up-token-number-${i}`, name: "No One", password: PASSWORD }, headers: { "x-forwarded-for": "203.0.113.77" } })).status);
    assert.equal(s.at(-1), 429);
    const token = await B.invite({ email: "real@bbb-1.test", role: "student", name: "Real Kid", grade: 9, teacherId: B.teacherId });
    assert.equal((await call(r.accept, { body: { token, name: "Real Kid", password: PASSWORD }, headers: { "x-forwarded-for": "203.0.113.77" } })).status, 200);
  });
});

describe("change history", () => {
  test("nobody can write their own history entry", async () => {
    const s = await settingsOf(A.teacher);
    const res = await call(r.command, { cookie: A.teacher, body: { type: "update-settings", patch: { classLimits: { ...s.classLimits, [A.teacherId]: 2 } }, audit: { action: "pass.denied", target: "Pass P-9999 · Maya Chen", prev: "FORGED", next: "FORGED" } } });
    assert.equal(res.status, 200);
    const e = lastAudit(A);
    assert.ok(!JSON.stringify(all("SELECT data_json FROM audit_events WHERE school_id = ?", A.schoolId)).match(/FORGED|Maya Chen/), JSON.stringify(e));
    assert.equal(e.action, "policy.changed");
    assert.equal(e.target, "Room 101 class limit");
    assert.equal(e.next, "2 at once");
    assert.equal(e.actorRole, "Teacher");
    assert.equal(e.actorId, one("SELECT id FROM users WHERE email = ?", A.email("teacher")).id, "the entry names the account, since names can be the same");
    const seen = async (cookie) => (await call(r.state, { method: "GET", cookie })).data.snapshot.state.audit.filter((x) => x.action === "policy.changed");
    assert.ok((await seen(A.admin)).some((x) => x.actorId === e.actorId));
    for (const cookie of [A.teacher, A.student]) {
      const rows = await seen(cookie);
      assert.ok(rows.length && rows.every((x) => !x.actorId), "account IDs are for administrators only");
    }
  });

  test("a settings change is always recorded, even when the request leaves that out", async () => {
    const s = await settingsOf(A.admin);
    const before = auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { permissions: { ...s.permissions, studentSelfReturn: !s.permissions.studentSelfReturn } } } });
    assert.equal(auditCount(A), before + 1);
    const e = lastAudit(A);
    assert.equal(e.action, "permissions.changed");
    assert.equal(e.target, "Students: End their own pass");
    assert.deepEqual([e.prev, e.next], [s.permissions.studentSelfReturn ? "Allowed" : "Not allowed", s.permissions.studentSelfReturn ? "Not allowed" : "Allowed"]);
  });

  test("several changes in one request are each recorded; no change records nothing", async () => {
    const s = await settingsOf(A.admin);
    let before = auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { classPassLimit: s.classPassLimit + 1, policies: { ...s.policies, nurse: { ...s.policies.nurse, timeLimitMin: s.policies.nurse.timeLimitMin + 1 } } }, reason: "Trying it out" } });
    const added = all("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY rowid DESC LIMIT ?", A.schoolId, auditCount(A) - before).map((x) => JSON.parse(x.data_json));
    assert.deepEqual(added.map((e) => e.action).sort(), ["destination.updated", "policy.changed"]);
    assert.ok(added.every((e) => e.reason === "Trying it out"));
    before = auditCount(A);
    await call(r.command, { cookie: A.admin, body: { type: "update-settings", patch: { classPassLimit: s.classPassLimit + 1 } } });
    assert.equal(auditCount(A), before);
  });

  test("closing a place and changing its rules in one save records both; editing the closure reason is recorded", async () => {
    const policy = (patch, reason) => call(r.command, { cookie: A.admin, body: { type: "update-policy", destinationId: "library", patch, reason } });
    let before = auditCount(A);
    assert.equal((await policy({ status: "closed", statusReason: "Water leak", timeLimitMin: 33 }, "Emergency")).status, 200);
    const added = all("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY rowid DESC LIMIT ?", A.schoolId, auditCount(A) - before).map((x) => JSON.parse(x.data_json));
    assert.deepEqual(added.map((e) => e.action).sort(), ["destination.status", "destination.updated"]);
    assert.match(added.find((e) => e.action === "destination.updated").next, /33 min/);
    before = auditCount(A);
    await policy({ status: "closed", statusReason: "Being painted" }, "New reason");
    assert.equal(auditCount(A), before + 1);
    assert.match(lastAudit(A).next, /Being painted/);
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

  test("the database refuses to edit history, or to delete it early", () => {
    const id = one("SELECT id FROM audit_events WHERE school_id = ? LIMIT 1", A.schoolId).id;
    assert.throws(() => getDb().prepare("UPDATE audit_events SET actor = 'Someone else' WHERE school_id = ? AND id = ?").run(A.schoolId, id), /history/i);
    assert.throws(() => getDb().prepare("INSERT OR REPLACE INTO audit_events SELECT school_id, id, at, 'Someone else', action, target, data_json FROM audit_events WHERE school_id = ? AND id = ?").run(A.schoolId, id), /history/i);
    assert.throws(() => getDb().prepare("DELETE FROM audit_events WHERE school_id = ? AND id = ?").run(A.schoolId, id), /history/i);
  });

  test("entries older than the school's retention period can still be cleared", async () => {
    const { purgeExpired } = await import("@/server/repo");
    const settings = await settingsOf(A.admin);
    const old = Date.now() - (settings.privacy.auditRetentionYears * 365 + 2) * 86_400_000;
    getDb().prepare("INSERT INTO audit_events (school_id, id, at, actor, action, target, data_json) VALUES (?, 'AU-old', ?, 'x', 'settings.changed', 'x', '{}')").run(A.schoolId, old);
    purgeExpired(getDb(), A.schoolId, settings, Date.now());
    assert.equal(one("SELECT count(*) AS n FROM audit_events WHERE id = 'AU-old'").n, 0);
  });
});

describe("people, device and sign-in records", () => {
  const log = async (s, who = "admin") => call(r.access, { method: "GET", cookie: s[who] });

  test("inviting, joining, removing, device keys and sign-ins are recorded with who did them", async () => {
    const C = await newSchool(app, "CCC-1");
    await C.invite({ email: "gone@ccc-1.test", role: "student", name: "Gone Soon", grade: 9, teacherId: C.teacherId });
    const inv = one("SELECT id FROM invitations WHERE school_id = ? AND email = 'gone@ccc-1.test'", C.schoolId).id;
    await call(r.revokeInvite, { cookie: C.admin, body: { id: inv } });
    const dev = (await call(r.devices, { cookie: C.admin, body: { name: "Door counter", facilityIds: ["b1-boys"] } })).data;
    await call(r.revokeDevice, { cookie: C.admin, body: { id: dev.id } });
    await login(C, "teacher", "wrong-password", { "x-forwarded-for": "192.0.2.44" });
    await login(C, "teacher", PASSWORD, { "x-forwarded-for": "192.0.2.44" });
    const student = one("SELECT id FROM memberships WHERE school_id = ? AND role = 'student'", C.schoolId).id;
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

  test("reaching the limit, an invitation used for guessing, and signing out are recorded; old entries can be paged", async () => {
    const D = await newSchool(app, "DDD-1");
    for (let i = 0; i < 12; i++) await login(D, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() });
    const token = await A.invite({ email: D.email("student"), role: "admin", name: "Someone Else" });
    await call(r.accept, { body: { token, name: "Someone Else", password: "wrong-guess-1" }, headers: { "x-forwarded-for": newAddress() } });
    await call(r.logout, { cookie: D.student });
    const { events } = (await log(D)).data;
    const count = (type, target) => events.filter((e) => e.type === type && e.target === target).length;
    assert.deepEqual([count("sign-in.failed", "Teacher DDD-1"), count("sign-in.blocked", "Teacher DDD-1")], [8, 1]);
    assert.match(events.find((e) => e.type === "sign-in.failed" && e.target === "Student DDD-1").detail, /invitation/);
    assert.equal(count("sign-out", "Student DDD-1"), 1);
    assert.ok(!JSON.stringify((await log(A)).data).includes("DDD-1 "), "the inviting school learns nothing about the other school's account");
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
    assert.ok(!JSON.stringify(all("SELECT * FROM access_events")).includes("my-secret-password"));
  });

  test("the database refuses to edit or delete them early", () => {
    assert.throws(() => getDb().exec("UPDATE access_events SET actor = 'x'"), /history/i);
    assert.throws(() => getDb().exec("DELETE FROM access_events"), /history/i);
  });
});

describe("schools stay separate", () => {
  test("an administrator of one school cannot touch another school's records", async () => {
    await call(r.command, { cookie: B.student, body: { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true } });
    const pass = one("SELECT id, status FROM passes WHERE school_id = ?", B.schoolId);
    assert.ok(pass, "test needs a real pass in school B");
    await B.invite({ email: "pending@bbb-1.test", role: "admin", name: "Pending Person" });
    const dev = (await call(r.devices, { cookie: B.admin, body: { name: "Door", facilityIds: ["b1-boys"] } })).data;
    const id = (sql) => one(sql, B.schoolId).id;
    const cmd = (body) => call(r.command, { cookie: A.admin, body });
    const tries = {
      approve: await cmd({ type: "approve", passId: pass.id }),
      deny: await cmd({ type: "deny", passId: pass.id, reason: "x" }),
      end: await cmd({ type: "end-pass", passId: pass.id }),
      verify: await cmd({ type: "verify", passId: pass.id }),
      exception: await cmd({ type: "add-exception", exception: { studentId: B.studentId, kind: "extended-time", extraMinutes: 5, reason: "x", effectiveFrom: 0 } }),
      coverage: await cmd({ type: "set-coverage", teacherId: B.teacherId, substitute: "Zed", reason: "x" }),
      removeMember: await call(r.removeMember, { cookie: A.admin, body: { id: id("SELECT id FROM memberships WHERE school_id = ? AND role = 'student'") } }),
      revokeInvite: await call(r.revokeInvite, { cookie: A.admin, body: { id: id("SELECT id FROM invitations WHERE school_id = ? AND accepted_at IS NULL AND revoked_at IS NULL") } }),
      revokeDevice: await call(r.revokeDevice, { cookie: A.admin, body: { id: dev.id } }),
      inviteUnderTheirTeacher: await call(r.invite, { cookie: A.admin, body: { email: "q@aaa-1.test", role: "student", name: "Q Q", grade: 9, teacherId: B.teacherId } }),
    };
    for (const [k, v] of Object.entries(tries)) assert.ok([400, 403, 404].includes(v.status), `${k} returned ${v.status}`);
    assert.equal(one("SELECT status FROM passes WHERE school_id = ? AND id = ?", B.schoolId, pass.id).status, pass.status);
    assert.equal(one("SELECT revoked_at FROM devices WHERE id = ?", dev.id).revoked_at, null);
  });

  test("a school id in the request is ignored, and no snapshot mentions the other school", async () => {
    await call(r.command, { cookie: A.admin, body: { type: "chat-send", text: "hello from A", schoolId: B.schoolId } });
    assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE school_id = ?", B.schoolId).n, 0);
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
    const id = one("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'second@aaa-1.test'").id;
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id } })).status, 200);
    release();
    assert.equal((await slow).status, 401);
    assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE data_json LIKE '%sent after removal%'").n, 0);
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
    const weak = (token) => call(r.accept, { body: { token, name: "Known Person", password: "weak" }, headers: { "x-forwarded-for": newAddress() } });
    assert.deepEqual((await weak(known)).data, (await weak(unknown)).data);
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

  test("a damaged cookie means signed out, not a server error", async () => {
    const res = await call(r.session, { method: "GET", cookie: "rp_session=%E0%A4%A" });
    assert.deepEqual([res.status, res.data], [200, { signedIn: false }]);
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
