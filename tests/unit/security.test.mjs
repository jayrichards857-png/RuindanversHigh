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

  test("one address trying many accounts is stopped", async () => {
    const s = [];
    for (let i = 0; i < 110; i++) s.push((await login(B, `person${i}@bbb-1.test`, "Password123", { "x-forwarded-for": "203.0.113.50" })).status);
    assert.ok(s.includes(429), "never limited");
    assert.ok(checked(s) >= 60, "a school network must be able to make ordinary mistakes");
  });

  test("a limit ends after its 15 minutes", async () => {
    const until = Number((await login(B, "teacher", "wrong", { "x-forwarded-for": newAddress() })).headers.get("retry-after"));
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

