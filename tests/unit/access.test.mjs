// Every address of the API, one by one: who may use it, that it only accepts
// requests from RealPass's own pages, what it does with nonsense and database
// commands typed into text fields, and with another school's records.
//
// The lists below are written by hand on purpose. If the code and this file
// disagree, somebody has to decide which one is right. A new address that is
// not listed here fails the first test.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

process.env.REALPASS_SECRET_KEY = randomBytes(32).toString("base64");
const app = await openApp();
after(app.cleanup);
const { sql } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
for (const s of [A, B]) {
  s.monitor = await s.join(await s.invite({ email: s.email("monitor"), role: "monitor", name: `Monitor ${s.code}` }), `Monitor ${s.code}`);
  await s.invite({ email: s.email("waiting"), role: "monitor", name: "Still Waiting" });
}

const API = new URL("../../src/app/api/", import.meta.url);
const files = readdirSync(API, { recursive: true }).filter((f) => f.endsWith("route.api.ts"));
const found = files.flatMap((f) => [...readFileSync(new URL(f, API), "utf8").matchAll(/export const (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => `${m[1]} ${f.replace(/\/route\.api\.ts$/, "")}`)).sort();
const routes = Object.fromEntries(await Promise.all(files.map(async (f) => [f.replace(/\/route\.api\.ts$/, ""), await import(new URL(f, API).href)])));

const pass = { password: PASSWORD };
/** who may use it, and a well-formed request about records of school `s`. */
const ACCESS = {
  // Before signing in
  "GET health": ["anyone"],
  "GET session": ["anyone"],
  "GET schools/lookup": ["anyone", () => ({ code: "AAA-1" })],
  "GET demo/schools": ["anyone"],
  "POST demo/enter": ["anyone", () => ({ code: "RPS-DEMO-1042", role: "student" })],
  "POST auth/login": ["anyone", (s) => ({ code: s.code, email: s.email("teacher"), password: "wrong-password-1" })],
  "POST auth/logout": ["anyone"],
  "POST auth/verify": ["anyone", () => ({ challenge: "x".repeat(43), code: "123456" })],
  "POST auth/forgot": ["anyone", (s) => ({ code: s.code, email: s.email("teacher") })],
  "POST auth/reset": ["anyone", () => ({ token: "x".repeat(43), password: "quiet river stone 8" })],
  "POST auth/reset-preview": ["anyone", () => ({ token: "x".repeat(43) })],
  "POST auth/start": ["anyone", (s) => ({ provider: "google", code: s.code })],
  "GET auth/google/callback": ["anyone", () => ({ code: "x", state: "x" })],
  "GET auth/clever/callback": ["anyone", () => ({ code: "x", state: "x" })],
  "POST auth/link": ["anyone", () => pass],
  "POST invitations/preview": ["anyone", () => ({ token: "x".repeat(43) })],
  "POST invitations/accept": ["anyone", () => ({ token: "x".repeat(43), name: "Some Body", password: PASSWORD })],
  "POST page-error": ["anyone", () => ({ message: "Test", page: "test" })],
  // With a device key instead of a person
  "POST hardware/occupancy": ["device", () => ({ facilityId: "b2-girls", events: [{ direction: "entry", at: Date.now() }] })],
  "POST edge/enroll": ["device", () => ({ code: `rpe_${"x".repeat(43)}` })],
  "POST edge/events": ["device", () => ({ schema_version: "1.0", events: [] })],
  "POST edge/heartbeat": ["device", () => ({ schema_version: "1.0" })],
  "GET edge/config": ["device"],
  "POST edge/inventory": ["device", () => ({ schema_version: "1.0", ability: {}, cameras: [] })],
  "POST edge/key": ["device"],
  // Everybody who is signed in: their own things
  "GET state": ["signed-in"],
  "POST commands": ["signed-in", () => ({ type: "mark-read", ids: [] })],
  "GET account": ["signed-in"],
  "POST account/password": ["signed-in", () => ({ password: "wrong-password-1", next: "violet kettle 2027" })],
  "POST account/two-step": ["signed-in", () => ({ action: "start", password: "wrong-password-1" })],
  "POST account/sessions": ["signed-in", (s) => ({ id: s.ids?.session ?? "x" })],
  "POST account/unlink": ["signed-in", () => ({ provider: "google", password: "wrong-password-1" })],
  "POST demo/switch-role": ["demo", () => ({ role: "admin" })],
  // Administrators
  "GET access-log": ["admin"],
  "GET members": ["admin"],
  "GET invitations": ["admin"],
  "GET devices": ["admin"],
  "GET reports": ["admin", () => ({ days: "7" })],
  "GET connections": ["admin"],
  "POST invitations": ["admin", (s) => ({ email: `new${Math.random().toString(36).slice(2)}@x.test`, role: "student", name: "New Person", grade: 9, teacherId: s.teacherId })],
  "POST invitations/revoke": ["admin", (s) => ({ id: s.ids.invitation })],
  "POST members/edit": ["admin", (s) => ({ id: s.ids.studentMember, firstName: "Changed", lastName: "Name", grade: 12 })],
  "POST members/help": ["admin", (s) => ({ id: s.ids.studentMember, action: "reset-link", ...pass })],
  "POST members/links": ["admin", (s) => ({ ids: [s.ids.studentMember] })],
  "POST members/remove": ["admin", (s) => ({ id: s.ids.studentMember })],
  "POST roster": ["admin", () => ({ action: "preview", people: [{ role: "student", firstName: "Ada", lastName: "One", email: "ada@x.test", grade: 9, line: 2 }] })],
  "POST devices": ["admin", () => ({ name: "Door", facilityIds: ["b2-girls"] })],
  "POST devices/revoke": ["admin", (s) => ({ id: s.ids.device })],
  "POST devices/renew": ["admin", (s) => ({ id: s.ids.device })],
  "POST devices/mode": ["admin", (s) => ({ id: s.ids.device, mode: "test" })],
  "GET devices/test-events": ["admin", (s) => ({ id: s.ids.device })],
  "GET cameras": ["admin"],
  "POST cameras": ["admin", (s) => ({ op: "save", deviceId: s.ids.gateway, plan: { cameras: [] }, note: "Test" })],
  "POST building": ["admin", (s) => ({ op: "rename-building", id: "main", name: `${s.code} building` })],
  "POST connections": ["admin", () => ({ provider: "google", action: "disconnect", ...pass })],
  "POST students/export": ["admin", (s) => ({ id: s.studentId, ...pass })],
  "POST students/erase": ["admin", (s) => ({ id: s.studentId, confirmName: `Student ${s.code}`, ...pass })],
};

/** Which roles may send which command in a real school. */
const COMMANDS = {
  "request-pass": [["student"], { destinationId: "nurse", reason: "Not feeling well", urgent: true }],
  "answer-info": [["student"], { passId: "nope", answer: "Yes" }],
  cancel: [["student"], { passId: "nope" }],
  return: [["student"], { passId: "nope" }],
  approve: [["teacher", "admin"], { passId: "nope" }],
  deny: [["teacher", "admin"], { passId: "nope", reason: "Not now" }],
  "request-info": [["teacher", "admin"], { passId: "nope", question: "Why?" }],
  "end-pass": [["teacher", "admin"], { passId: "nope" }],
  verify: [["teacher", "admin"], { passId: "nope" }],
  extend: [["teacher", "admin"], { passId: "nope", minutes: 2 }],
  hold: [["teacher", "admin"], { passId: "nope", reason: "With the nurse" }],
  alert: [["teacher", "admin"], { alertId: "nope", op: "acknowledge" }],
  "ask-staff-to-check": [["teacher", "admin"], { alertId: "nope" }],
  "chat-send": [["teacher", "admin"], { text: "Hello" }],
  "chat-read": [["teacher", "admin"], {}],
  "add-exception": [["teacher", "admin"], (s) => ({ exception: { studentId: s.studentId, kind: "extended-time", reason: "Test", extraMinutes: 2, effectiveFrom: 0 } })],
  "set-coverage": [["teacher", "admin"], (s) => ({ teacherId: s.teacherId, substitute: "Sub", reason: "Out" })],
  "end-coverage": [["teacher", "admin"], (s) => ({ teacherId: s.teacherId })],
  "update-settings": [["admin"], { patch: { classPassLimit: 3 } }],
  "update-policy": [["admin"], { destinationId: "nurse", patch: { timeLimitMin: 9 } }],
  "publish-announcement": [["admin"], { announcement: { title: "Hi", body: "Text", audience: "everyone", severity: "info", expiresAt: 9e12 } }],
  "withdraw-announcement": [["admin"], { id: "nope" }],
  "revoke-exception": [["admin"], { id: "nope", note: "Done" }],
  "review-exception": [["admin"], { id: "nope", note: "Fine" }],
  "correct-occupancy": [["admin"], { facilityId: "b2-girls", observed: 1, reason: "Looked" }],
  report: [["monitor"], { kind: "crowd", placeId: "nurse" }],
  "start-secure-mode": [["admin"], { drill: true, note: "Test" }],
  "check-area": [["teacher", "monitor", "admin"], { areaId: "nope", wentAndLooked: true }],
  "someone-there": [["teacher", "monitor", "admin"], { areaId: "nope" }],
  "end-secure-mode": [["admin"], { note: "Test" }],
  "mark-read": [["student", "teacher", "monitor", "admin"], { ids: [] }],
  visit: [["student", "teacher", "monitor", "admin"], { key: "x" }],
  "set-paused": [[], { paused: true }],
  "reset-demo": [[], {}],
};

const ROLES = ["student", "teacher", "monitor", "admin"];
let n = 0;
/** Every request from a new address, so the limits on guessing don't get in the way of what is tested here. */
const ask = async (name, { cookie, body = {}, headers = {}, raw } = {}) => {
  const [method, path] = name.split(" ");
  const from = { "x-forwarded-for": `10.9.${(n >> 8) & 255}.${n++ & 255}` };
  const url = `http://localhost:3000/api/${path}${method === "GET" ? `?${new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]))}` : ""}`;
  const x = await call(routes[path], { method, cookie, url, headers: { ...from, ...headers }, body: method === "GET" ? undefined : (raw ?? body) });
  // Whatever happened, the answer never describes the inside of the server.
  // 503: this test server has no email account, and says so.
  assert.ok(x.status < 500 || (x.status === 503 && name === "POST auth/forgot"), `${name} failed with ${x.status}: ${JSON.stringify(x.data)}`);
  if (x.status >= 400) assert.doesNotMatch(JSON.stringify(x.data ?? ""), /syntax error|violates|relation "|node_modules|\.ts:\d|SELECT .* FROM/i, name);
  return x;
};
const bodyFor = (name, s) => ACCESS[name][1]?.(s) ?? {};
const listOf = (...who) => Object.keys(ACCESS).filter((k) => who.includes(ACCESS[k][0]));
const TABLES = (await sql.all("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'school_id' ORDER BY 1")).map((r) => r.t);
/** Everything the database holds about a school. */
const everything = async (s) => {
  const out = {};
  for (const t of TABLES) out[t] = (await sql.all(`SELECT to_jsonb(x) AS r FROM ${t} x WHERE school_id = ? ORDER BY to_jsonb(x)::text`, s.schoolId)).map((r) => r.r);
  // A request about school B may be written down at school A, but looking at B changes nothing there.
  return out;
};

before(async () => {
  for (const s of [A, B]) {
    const device = await ask("POST devices", { cookie: s.admin, body: { name: "Door", facilityIds: ["b2-girls"] } });
    assert.equal(device.status, 201, JSON.stringify(device.data));
    const gateway = await ask("POST devices", { cookie: s.admin, body: { name: "Gateway", kind: "gateway" } });
    assert.equal(gateway.status, 201, JSON.stringify(gateway.data));
    const members = (await ask("GET members", { cookie: s.admin })).data.members;
    s.ids = {
      device: device.data.id,
      gateway: gateway.data.id,
      invitation: (await ask("GET invitations", { cookie: s.admin })).data.invitations.find((i) => i.email === s.email("waiting")).id,
      studentMember: members.find((m) => m.email === s.email("student")).id,
      session: (await sql.one("SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = ?", s.email("student"))).id,
    };
  }
});

test("every address is in the list, and the list has no others", () => {
  assert.deepEqual(found, Object.keys(ACCESS).sort());
});

test("the API document names every address", () => {
  const doc = readFileSync(new URL("../../docs/api.md", import.meta.url), "utf8");
  for (const name of found) assert.ok(doc.includes(`\`${name.replace(" ", " /api/")}\``), `docs/api.md doesn't mention ${name}`);
});

describe("who may use what", () => {
  test("nothing about a school without signing in", async () => {
    for (const name of listOf("signed-in", "demo", "admin", "device")) {
      for (const cookie of [undefined, "rp_session=", `rp_session=${"A".repeat(43)}`]) {
        const x = await ask(name, { cookie, body: bodyFor(name, A) });
        assert.equal(x.status, 401, `${name} ${JSON.stringify(x.data)}`);
      }
    }
  });

  test("administrator addresses refuse every other role", async () => {
    const start = await everything(A);
    for (const name of listOf("admin")) for (const role of ["student", "teacher", "monitor"]) {
      const x = await ask(name, { cookie: A[role], body: bodyFor(name, A) });
      assert.equal(x.status, 403, `${name} as ${role}: ${JSON.stringify(x.data)}`);
    }
    assert.deepEqual(await everything(A), start, "nothing changed");
  });

  test("a session cookie is not a device key, and a device key is not a session", async () => {
    const key = (await ask("POST devices", { cookie: B.admin, body: { name: "Other door", facilityIds: ["b1-boys"] } })).data.token;
    assert.ok(key);
    const name = "POST hardware/occupancy";
    assert.equal((await ask(name, { cookie: A.admin, body: bodyFor(name, A) })).status, 401);
    for (const other of listOf("signed-in", "admin")) assert.equal((await ask(other, { headers: { authorization: `Bearer ${key}` }, body: bodyFor(other, B) })).status, 401, other);
    assert.equal((await ask(name, { headers: { authorization: `Bearer ${key}` }, body: bodyFor(name, B) })).status, 403, "only its own door");
  });

  test("changing role exists only in demo schools", async () => {
    for (const role of ROLES) assert.equal((await ask("POST demo/switch-role", { cookie: A[role], body: { role: "admin" } })).status, 403);
  });

  test("each command, by each role", async () => {
    const types = [...readFileSync(new URL("../../src/lib/commands.ts", import.meta.url), "utf8").matchAll(/^ {2}\| \{ type: "([\w-]+)"/gm)].map((m) => m[1]);
    assert.deepEqual(types.sort(), Object.keys(COMMANDS).sort(), "every command is in the list");
    for (const [type, [allowed, more]] of Object.entries(COMMANDS)) for (const role of ROLES) {
      const x = await ask("POST commands", { cookie: A[role], body: { type, ...(typeof more === "function" ? more(A) : more) } });
      const says = `${type} as ${role}: ${x.status} ${x.data?.error ?? ""}`;
      if (allowed.includes(role)) assert.ok([200, 404].includes(x.status), says);
      else assert.equal(x.status, 403, says);
    }
  });
});

describe("requests from other websites (CSRF)", () => {
  test("every address that changes something refuses them", async () => {
    for (const name of found.filter((f) => f.startsWith("POST") && ACCESS[f][0] !== "device")) {
      const cookie = A.admin;
      const body = bodyFor(name, A);
      assert.equal((await ask(name, { cookie, body, headers: { "x-realpass": "" } })).status, 403, `${name} without our header`);
      assert.equal((await ask(name, { cookie, body, headers: { origin: "https://evil.example" } })).status, 403, `${name} from another site`);
      assert.equal((await ask(name, { cookie, body, headers: { origin: "null" } })).status, 403, `${name} from a sandboxed page`);
    }
    assert.equal((await ask("GET state", { cookie: A.admin })).status, 200, "still signed in: nothing was carried out");
  });
});

describe("another school's records", () => {
  test("an administrator can't read or change them, whatever they send", async () => {
    const start = await everything(B);
    for (const name of listOf("admin", "signed-in")) {
      const mine = { schoolId: B.schoolId, school_id: B.schoolId, school: B.code, code: B.code };
      const x = await ask(name, { cookie: A.admin, body: { ...bodyFor(name, B), ...mine }, headers: { "x-school-id": B.schoolId } });
      const answer = JSON.stringify(x.data);
      for (const secret of [B.schoolId, B.studentId, B.email("student"), B.email("admin"), `Student ${B.code}`]) assert.ok(!answer.includes(secret), `${name} shows ${secret}: ${x.status}`);
    }
    for (const name of ["POST invitations/revoke", "POST members/edit", "POST members/help", "POST members/remove", "POST devices/revoke", "POST devices/renew", "POST devices/mode", "POST cameras", "POST students/export", "POST students/erase"]) assert.equal((await ask(name, { cookie: A.admin, body: bodyFor(name, B) })).status, 404, name);
    assert.deepEqual(await everything(B), start, "school B is exactly as it was");
  });

  test("a pass, an alert and an exception of another school don't exist", async () => {
    await ask("POST commands", { cookie: B.student, body: { type: "request-pass", ...COMMANDS["request-pass"][1] } });
    const id = (await sql.one("SELECT id FROM passes WHERE school_id = ? ORDER BY requested_at DESC LIMIT 1", B.schoolId)).id;
    // Schools number their passes separately, so school A can have its own pass with this number.
    await sql.run("UPDATE passes SET id = 'p-only-at-b' WHERE school_id = ? AND id = ?", B.schoolId, id);
    const start = await everything(B);
    for (const type of ["approve", "deny", "request-info", "end-pass", "verify", "extend", "hold"]) for (const role of ["teacher", "admin"]) assert.equal((await ask("POST commands", { cookie: A[role], body: { type, ...COMMANDS[type][1], passId: "p-only-at-b" } })).status, 404, `${type} as ${role}`);
    for (const type of ["cancel", "return", "answer-info"]) assert.equal((await ask("POST commands", { cookie: A.student, body: { type, ...COMMANDS[type][1], passId: "p-only-at-b" } })).status, 404, type);
    assert.deepEqual(await everything(B), start);
  });
});

describe("nonsense and attacks in the text", () => {
  const isOdd = (name) => ["POST auth/logout", "POST page-error", "POST auth/forgot", "POST account/sessions"].includes(name); // don't need a body, or never say what was wrong
  const as = (name) => (["admin", "signed-in"].includes(ACCESS[name][0]) ? A.admin : undefined);

  test("a request that isn't what was expected is refused, never a server error", async () => {
    for (const name of found.filter((f) => f.startsWith("POST"))) for (const raw of ["not json", "", "null", "[]", "42", '"text"', '{"__proto__":{"role":"admin"}}', `{"a":${"[".repeat(2000)}${"]".repeat(2000)}}`]) {
      const x = await ask(name, { cookie: as(name), raw });
      if (!isOdd(name)) assert.ok(x.status >= 400, `${name} accepted ${raw.slice(0, 40)}`);
    }
    assert.equal({}.role, undefined);
  });

  test("a very large request is refused", async () => {
    const raw = JSON.stringify({ type: "chat-send", text: "x".repeat(3_000_000) });
    for (const name of ["POST commands", "POST auth/login", "POST roster"]) assert.equal((await ask(name, { cookie: as(name), raw })).status, 413, name);
  });

  test("database commands in any text field are only text", async () => {
    const ATTACKS = ["' OR '1'='1", "'; DROP TABLE users; --", "\\'; DELETE FROM sessions; --", "$1", "${7*7}", "%' OR 1=1 --", "a\u0000b", "1); SELECT pg_sleep(5); --"];
    /** The same request with one text replaced, for each text in it. */
    const variants = (o, evil) => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [{ ...o, [k]: evil }] : v && typeof v === "object" && !Array.isArray(v) ? variants(v, evil).map((w) => ({ ...o, [k]: w })) : []));
    const tables = async () => (await sql.one("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'")).n;
    const people = async () => (await sql.one("SELECT count(*)::int AS n FROM users WHERE password_hash IS NOT NULL")).n;
    const [t, p] = [await tables(), await people()];
    const began = Date.now();
    for (const name of found.filter((f) => ACCESS[f][0] !== "device" && f !== "POST account/password")) for (const evil of ATTACKS) for (const body of variants(bodyFor(name, A), evil)) {
      const x = await ask(name, { cookie: as(name), body });
      if (/auth\/(login|link|verify|reset)$/.test(name)) assert.ok(x.status >= 400 && !x.cookie?.includes("rp_session=") , `${name} let ${evil} in`);
    }
    for (const [type, [allowed, more]] of Object.entries(COMMANDS)) for (const evil of ATTACKS) for (const body of variants(typeof more === "function" ? more(A) : more, evil)) await ask("POST commands", { cookie: A[allowed[0] ?? "admin"], body: { type, ...body } });
    assert.deepEqual([await tables(), await people()], [t, p]);
    assert.ok(Date.now() - began < 60_000, "nothing slept");
  });

  test("the code never builds a database command out of request text", () => {
    // Every value goes to PostgreSQL separately ($1, $2, …). The few `${…}` inside
    // SQL are fixed pieces of our own code; this list makes a new one stand out.
    const dir = new URL("../../src/server/", import.meta.url);
    const seen = [];
    for (const f of readdirSync(dir)) for (const m of readFileSync(new URL(f, dir), "utf8").matchAll(/\.(?:one|all|run|query)(?:<[^`(]*>)?\(\s*`([^`]*)`/g)) for (const v of m[1].matchAll(/\$\{([^}]*)\}/g)) seen.push(`${f}: ${v[1]}`);
    assert.deepEqual([...new Set(seen)].sort(), [
      "backup.ts: escapeIdentifier(t)", // names of our own tables
      "backup.ts: name", // a temporary database, named by us
      "bathroom-privacy.ts: WHICH",
      "bathroom-privacy.ts: which",
      "building.ts: table",
      'db.ts: escapeLiteral(schoolId ?? "")', // from the session, and escaped
      "devices.ts: COLUMNS",
      "live.ts: LIVE_SQL",
      "migrate.ts: escapeIdentifier(user)", // the server's own settings
      "migrate.ts: password", // the same, escaped where it is made
      "provider-sign-in.ts: USER",
      "records.ts: escapeIdentifier(t)",
      "records.ts: t",
      "repo.ts: LIVE_SQL",
      "repo.ts: link",
      'repo.ts: names.join(", ")',
      "repo.ts: table",
      "reports.ts: DAY",
      "secrets.ts: column",
      "secrets.ts: of",
      "secrets.ts: table",
    ]);
  });
});

