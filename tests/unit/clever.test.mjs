// Signing in with Clever and bringing people in from it, against a stand-in for
// Clever (tests/fake-clever.mjs). It proves HallTempo follows the rules and
// refuses what it must. It does not prove the real Clever agrees.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";
import { CLIENT, fakeClever } from "../fake-clever.mjs";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const c = await fakeClever();
Object.assign(process.env, { REALPASS_TEST_CLEVER: c.url, CLEVER_CLIENT_ID: CLIENT.id, CLEVER_CLIENT_SECRET: CLIENT.secret, REALPASS_SECRET_KEY: randomBytes(32).toString("base64") });
const app = await openApp();
after(app.cleanup);
after(c.close);
const { routes: r, sql, getDb } = app;
const { syncAll } = await import("@/server/connections");
const { clever, cleverIsStandIn } = await import("@/server/clever");
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
const X = await newSchool(app, "XXX-1");

/* A district with two high schools, and another district. */
const [NORTH, SOUTH, OTHER] = ["5c0north", "5c0south", "9f0other"];
const KEY = `district-key-${randomBytes(8).toString("hex")}`;
const person = (id, first, last, email, roles, district = "d1") => ({ id, district, name: { first, last }, email, roles, created: "2026-08-01T00:00:00.000Z", last_modified: "2026-08-01T00:00:00.000Z" });
const teacher = (id, first, last, school, email = `${last.toLowerCase()}@clv.test`) => person(id, first, last, email, { teacher: { school, schools: [school], title: "Mr.", sis_id: "1", legacy_id: "L" } });
const student = (id, first, last, grade, school = NORTH, email = `${last.toLowerCase()}@clv.test`) =>
  person(id, first, last, email, { student: { school, schools: [school], grade, dob: "04/05/2010", iep_status: "Y", race: "Asian", location: { address: "12 Secret Street", zip: "11211" }, sis_id: "9" } });
const section = (id, subject, t, students, school = NORTH) => ({ id, district: "d1", school, subject, teacher: t, teachers: [t], students, name: "x" });
const reset = () => {
  c.districts = new Map([["d1", KEY], ["d2", "other-district-key"]]);
  c.schools = [{ id: NORTH, district: "d1", name: "North High" }, { id: SOUTH, district: "d1", name: "South High" }, { id: OTHER, district: "d2", name: "Elsewhere High" }];
  c.users = [
    person("a1", "Nora", "Principal", "nora@clv.test", { staff: { schools: [NORTH], roles: ["PortalOnly"] } }),
    person("a2", "Dana", "District", "dana@clv.test", { district_admin: { title: "IT" }, teacher: { school: SOUTH, schools: [SOUTH] } }),
    person("a3", "Omar", "Other", "omar@clv.test", { district_admin: {} }, "d2"),
    teacher("t1", "Tess", "Banks", NORTH),
    teacher("t2", "Theo", "Carter", NORTH),
    teacher("t9", "Sam", "South", SOUTH),
    student("s1", "Ana", "Lee", "9"),
    student("s2", "Max", "Roy", "12"),
    student("s3", "Kid", "Small", "6"),
    student("s4", "No", "Email", "10", NORTH, null),
    student("s5", "Zoë", "Ünal", "11", NORTH, "zoe@clv.test"),
    student("s9", "Far", "Away", "9", SOUTH),
    person("p1", "", "A Parent", "parent@clv.test", { contact: { phone: "555" } }),
  ];
  c.sections = [section("e1", "homeroom/advisory", "t2", ["s1"]), section("e2", "homeroom/advisory", "t1", ["s1", "s2"]), section("e3", "math", "t1", ["s1"]), section("e4", "math", "t1", ["s2"]), section("e5", "science", "t1", ["s2"]), section("e6", "homeroom/advisory", "t9", ["s5"])];
  Object.assign(c, { trouble: [], odd: {}, pageSize: 1000 });
};
beforeEach(() => {
  c.trouble = [];
  c.odd = {};
  c.requests.length = 0;
});
reset();

const jar = (...parts) => parts.filter(Boolean).join("; ");
const get = (route, cookie, url) => call(route, { method: "GET", cookie, url });
async function trip(startResponse, account, { odd = {}, cookie, tamper = (x) => x } = {}) {
  assert.equal(startResponse.status, 200, JSON.stringify(startResponse.data));
  c.account = account;
  c.odd = odd;
  const step = tamper({ url: c.agree(startResponse.data.url), flow: startResponse.cookie });
  const x = await get(r.cleverBack, jar(step.flow, cookie), step.url);
  return { ...x, to: x.headers.get("location") };
}
const start = (code) => call(r.start, { body: { provider: "clever", code } });
const signIn = async (account, options, code = A.code) => trip(await start(code), account, options);
const connect = async (school, account, options = {}) => trip(await call(r.connections, { cookie: school.admin, body: { action: "connect", provider: "clever", password: PASSWORD } }), account, { cookie: school.admin, ...options });
const act = (cookie, body) => call(r.connections, { cookie, body: { provider: "clever", ...body } });
const status = async (cookie = A.admin) => (await get(r.connections, cookie)).data.clever;
const me = async (cookie) => (await get(r.session, cookie)).data;
const sessionOf = (x) => x.setCookie.find((s) => s.startsWith("rp_session="))?.split(";")[0];
const linkCookie = (x) => x.setCookie.find((s) => s.startsWith("rp_link="))?.split(";")[0];
const bring = async (cookie, extra = {}) => {
  const p = (await act(cookie, { action: "preview", ...extra })).data;
  assert.ok(p.plan, JSON.stringify(p));
  const done = await act(cookie, { action: "apply", ...extra, expect: { add: p.plan.add.length, change: p.plan.change.length, leave: p.plan.leave.length } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  return done.data;
};
const people = async (schoolId) => (await sql.one("SELECT count(*)::int AS n FROM memberships WHERE school_id = ? AND status = 'active'", schoolId)).n;

describe("connecting a school to Clever", () => {
  test("isn't offered before, and only an administrator can start it, with their password", async () => {
    assert.equal((await start(A.code)).status, 409);
    const body = { action: "connect", provider: "clever", password: PASSWORD };
    for (const [cookie, want] of [[undefined, 401], [A.teacher, 403], [A.student, 403]]) assert.equal((await call(r.connections, { cookie, body })).status, want);
    assert.equal((await call(r.connections, { cookie: A.admin, body: { ...body, password: "wrong-password-1" } })).status, 403);
    assert.equal((await status()).connected, null);
  });

  test("a wrong setting can't send sign-ins to another computer", () => {
    process.env.REALPASS_PUBLIC_URL = "https://pass.example.org";
    assert.equal(cleverIsStandIn(), false);
    assert.deepEqual([clever().authorize, clever().token], ["https://clever.com/oauth/authorize", "https://clever.com/oauth/tokens"]);
    delete process.env.REALPASS_PUBLIC_URL;
    assert.equal(cleverIsStandIn(), true);
  });

  test("the account must run a school in Clever", async () => {
    for (const who of ["t1", "s1"]) assert.match((await connect(A, who)).to, /connection=not-staff/, who);
    assert.match((await connect(A, "a1", { odd: { me: { authorized_by: "user" } } })).to, /connection=unavailable/, "a private Clever account");
    assert.match((await connect(A, "a1", { odd: { me: { id: "a2" } } })).to, /connection=unavailable/, "an answer about somebody else");
    assert.match((await connect(A, "a1", { odd: { deny: true } })).to, /connection=cancelled/);
    assert.equal((await connect(A, "a1", { cookie: B.admin })).to.includes("connection=expired"), true, "finished by another school's administrator");
    assert.equal((await status()).connected, null);
  });

  test("saves which district it is, and no key", async () => {
    assert.match((await connect(A, "a1")).to, /connection=ok&with=clever/);
    const s = await status();
    assert.deepEqual([s.connected.account, s.connected.district, s.connected.allowed, s.connected.school, s.connected.people], ["nora@clv.test", "d1", [NORTH], null, false]);
    const row = await sql.one("SELECT * FROM connections WHERE school_id = ?", A.schoolId);
    assert.equal(row.refresh_token, null);
    assert.ok(!JSON.stringify(row).includes(KEY));
    const token = c.requests.find((q) => q.path === "/oauth/tokens" && q.method === "POST");
    assert.match(token.auth, /^Basic /);
    assert.ok(!("client_secret" in token.form), "the secret is only in the header");
  });
});

describe("a school only gets its own people", () => {
  test("somebody who is staff at one school can't choose another", async () => {
    const seen = (await act(A.admin, { action: "preview" })).data;
    assert.deepEqual(seen.schools, [{ id: NORTH, name: "North High" }]);
    for (const school of [SOUTH, OTHER]) for (const action of ["preview", "apply"]) assert.equal((await act(A.admin, { action, school, expect: {} })).status, 403, `${action} ${school}`);
    assert.ok(!c.requests.some((q) => q.path.includes(SOUTH) || q.path.includes(OTHER)), "Clever wasn't even asked");
    for (const school of ["../users", `${NORTH}/../${SOUTH}`, `${NORTH}?x=1`]) assert.equal((await act(A.admin, { action: "preview", school })).status, 400, school);
  });

  test("a district administrator sees the schools of that district only, and has to choose", async () => {
    assert.match((await connect(B, "a2")).to, /connection=ok/);
    const p = (await act(B.admin, { action: "preview" })).data;
    assert.deepEqual(p.schools.map((s) => s.name), ["North High", "South High"]);
    assert.equal(p.school, null);
    assert.equal(p.plan.add.length, 0);
    assert.equal((await act(B.admin, { action: "apply", expect: { add: 0, change: 0, leave: 0 } })).status, 400, "nothing is saved without a choice");
    assert.equal((await act(B.admin, { action: "preview", school: OTHER })).status, 409);
    const south = (await act(B.admin, { action: "preview", school: SOUTH })).data;
    assert.deepEqual(south.plan.add.map((l) => l.name).sort(), ["Dana District", "Far Away", "Sam South"], "Dana runs the district and also teaches there");
  });

  test("a key or a record of another district is refused", async () => {
    c.odd = { owner: { owner: { type: "district", id: "d2" } } };
    assert.equal((await act(A.admin, { action: "preview" })).status, 409);
    c.odd = { owner: { owner: undefined } };
    assert.equal((await act(A.admin, { action: "preview" })).status, 409, "an answer that doesn't say whose key it is");
    c.odd = { foreign: true };
    assert.equal((await act(A.admin, { action: "preview" })).status, 502);
    c.odd = {};
    assert.equal((await act(A.admin, { action: "preview" })).status, 200);
    assert.equal((await status()).connected.problem, null, "all is well again");
  });

  test("other roles and schools can't use it", async () => {
    for (const cookie of [A.teacher, A.student]) assert.equal((await act(cookie, { action: "preview" })).status, 403);
    assert.equal((await act(X.admin, { action: "preview" })).status, 404);
  });
});

describe("bringing people in", () => {
  test("shows teachers, students, homerooms and what is wrong, and changes nothing", async () => {
    // Somebody already at the school, with a password.
    c.users.push(teacher("t3", "Teacher", "AAA-1", NORTH, "teacher@aaa-1.test"));
    const before = await people(A.schoolId);
    const { plan, applied } = (await act(A.admin, { action: "preview" })).data;
    assert.equal(applied, false);
    assert.deepEqual(plan.add.map((l) => `${l.name}: ${l.text}`).sort(), ["Ana Lee: Student, grade 9", "Max Roy: Student, grade 12", "Tess Banks: Teacher", "Theo Carter: Teacher", "Zoë Ünal: Student, grade 11"]);
    assert.deepEqual(plan.problems.map((l) => `${l.name}: ${l.text}`).sort(), ["Kid Small: HallTempo works with grades 9 to 12.", "No Email: The email address is missing."]);
    assert.match(plan.change[0].text, /after typing their HallTempo password once/);
    assert.equal(await people(A.schoolId), before);
    assert.ok(!c.requests.some((q) => q.path.endsWith("/users") && !["student", "teacher"].includes(q.query.role)), "parents aren't asked for");
  });

  test("does what was shown; the homeroom made last wins, and the main subject is filled in", async () => {
    await bring(A.admin);
    const rows = await sql.all("SELECT s.first_name, t.display_name FROM students s LEFT JOIN teachers t ON t.school_id = s.school_id AND t.id = s.teacher_id WHERE s.school_id = ? AND s.first_name IN ('Ana', 'Max', 'Zoë') ORDER BY 1", A.schoolId);
    assert.deepEqual(rows.map((x) => [x.first_name, x.display_name]), [["Ana", "Mr. Banks"], ["Max", "Mr. Banks"], ["Zoë", null]]);
    assert.equal((await sql.one("SELECT subject FROM teachers WHERE school_id = ? AND name = 'Tess Banks'", A.schoolId)).subject, "Math");
    assert.equal((await status()).connected.schoolName, "North High");
    const again = (await act(A.admin, { action: "preview" })).data.plan;
    assert.deepEqual([again.add.length, again.change.length, again.leave.length], [0, 0, 0], "a second look finds nothing new");
  });

  test("birthdays, addresses, race and support plans never reach the database", async () => {
    const tables = (await sql.all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")).map((x) => x.t);
    for (const t of tables) {
      const all = JSON.stringify(await sql.all(`SELECT to_jsonb(x) AS j FROM ${t} x`));
      for (const secret of ["04/05/2010", "Secret Street", "iep_status", "Asian", KEY]) assert.ok(!all.includes(secret), `${secret} in ${t}`);
    }
  });

  test("works through pages and waits when Clever is busy", async () => {
    c.pageSize = 2;
    c.trouble = [429, 503, 500];
    const { plan } = (await act(A.admin, { action: "preview" })).data;
    assert.equal(plan.same, 6);
    assert.ok(c.requests.filter((q) => q.query.starting_after).length >= 3);
    c.pageSize = 1000;
  });

  test("half a list is never used", async () => {
    c.trouble = Array(20).fill(503);
    assert.equal((await act(A.admin, { action: "preview" })).status, 502);
    c.trouble = [];
    c.pageSize = 2;
    for (const next of ["https://evil.example/v3.0/x", "//evil.example/x", `/v3.0/schools/${NORTH}/users?role=student&limit=1000`]) {
      c.odd = { next };
      assert.equal((await act(A.admin, { action: "preview" })).status, 502, next);
    }
    Object.assign(c, { pageSize: 1000, odd: {} });
  });
});

describe("signing in with Clever", () => {
  test("somebody the school's list brought in is in right away", async () => {
    const x = await signIn("s1");
    assert.equal(x.to, "/app");
    const who = await me(sessionOf(x));
    assert.deepEqual([who.userName, who.role, who.schoolCode], ["Ana Lee", "student", A.code]);
    const asked = c.requests.map((q) => q.path);
    assert.ok(asked.includes("/v3.0/me") && !asked.includes("/oauth/certs"));
  });

  test("an account that was in use before needs its password once", async () => {
    const x = await signIn("t3");
    assert.match(x.to, /link=clever/);
    assert.equal(sessionOf(x), undefined);
    assert.equal((await call(r.linkIt, { cookie: linkCookie(x), body: { password: "wrong-password-1" } })).status, 401);
    assert.match((await signIn("t3")).to, /link=clever/, "still not linked");
    const linked = await call(r.linkIt, { cookie: linkCookie(await signIn("t3")), body: { password: PASSWORD } });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal((await signIn("t3")).to, "/app", "from now on Clever is enough");
  });

  test("the same email address alone never opens an account", async () => {
    // Clever doesn't check addresses, so somebody could have the administrator's there.
    c.users.push(person("z1", "Evil", "Twin", "admin@aaa-1.test", { student: { school: SOUTH, schools: [SOUTH] } }), person("z2", "Evil", "Two", "nopass@aaa-1.test", { student: { school: SOUTH, schools: [SOUTH] } }));
    const x = await signIn("z1");
    assert.match(x.to, /link=clever/, "the administrator's password is needed");
    assert.equal(sessionOf(x), undefined);
    // An account that was added from a file and never used: not even that.
    const file = [{ role: "monitor", firstName: "No", lastName: "Pass", email: "nopass@aaa-1.test" }];
    assert.equal((await call(r.roster, { cookie: A.admin, body: { action: "apply", people: file, expect: { add: 1, change: 0 } } })).status, 200);
    assert.match((await signIn("z2")).to, /problem=not-linked/);
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM identities WHERE subject IN ('z1', 'z2')")).n, 0);
  });

  test("strangers and invited people get an explanation", async () => {
    assert.match((await signIn("s9")).to, /problem=not-linked/);
    await A.invite({ email: "invited@clv.test", role: "monitor", name: "In Vited" });
    c.users.push(person("i1", "In", "Vited", "Invited@clv.test", { staff: { schools: [NORTH] } }));
    assert.match((await signIn("i1")).to, /problem=invited/);
  });

  test("answers this browser didn't ask for are refused, and a code works once", async () => {
    const other = await start(A.code);
    assert.match((await signIn("s1", { tamper: (x) => ({ ...x, flow: other.cookie }) })).to, /problem=expired/, "another browser's");
    assert.match((await signIn("s1", { tamper: (x) => ({ ...x, flow: undefined }) })).to, /problem=expired/);
    let used;
    assert.equal((await signIn("s1", { tamper: (x) => (used = x) })).to, "/app");
    assert.match((await get(r.cleverBack, used.flow, used.url)).headers.get("location"), /problem=expired/);
    // A sign-in that was started for Google can't be finished with Clever.
    assert.match((await get(r.googleBack, other.cookie, c.agree(other.data.url).replace("clever", "google"))).headers.get("location"), /problem=expired&with=google/);
  });

  test("a signed statement is checked too, if Clever sends one", async () => {
    assert.equal((await signIn("s1", { odd: { idToken: {} } })).to, "/app");
    for (const [what, idToken] of Object.entries({ "somebody else": { sub: "s2" }, "another app": { aud: "x" }, "another sign-in": { nonce: "x" }, "too old": { exp: 1 } })) assert.match((await signIn("s1", { odd: { idToken } })).to, /problem=unavailable/, what);
  });

  test("two-step sign-in, removal and the switch still apply", async () => {
    await sql.run("UPDATE users SET totp_since = 1, totp_secret = 'x' WHERE school_id = ? AND email = 'roy@clv.test'", A.schoolId);
    assert.match((await signIn("s2")).to, /#step=/);
    await sql.run("UPDATE users SET totp_since = NULL, totp_secret = NULL WHERE school_id = ? AND email = 'roy@clv.test'", A.schoolId);
    await act(A.admin, { action: "sign-in", on: false });
    assert.equal((await start(A.code)).status, 409);
    await act(A.admin, { action: "sign-in", on: true });
    const id = (await get(r.members, A.admin)).data.members.find((m) => m.email === "carter@clv.test").id;
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id } })).status, 200);
    assert.match((await signIn("t2")).to, /problem=not-linked/);
    assert.match((await act(A.admin, { action: "preview" })).data.plan.notes.map((n) => n.text).join(), /removed by an administrator/);
  });
});

describe("opening HallTempo from Clever's own page", () => {
  const BACK = "http://localhost:3000/api/auth/clever/callback";
  /** Clicks HallTempo in Clever; our answer starts a sign-in of our own. */
  const open = async (who) => {
    c.account = who;
    const first = await get(r.cleverBack, undefined, c.portal(BACK));
    const to = first.headers.get("location");
    if (!to.startsWith(c.url)) return { to, first };
    const x = await get(r.cleverBack, first.cookie, c.agree(to));
    return { ...x, first, to: x.headers.get("location") };
  };

  test("starts again with our own values, and finds the school", async () => {
    const x = await open("s1");
    assert.match(x.first.headers.get("location"), /[?&]state=/);
    assert.equal(sessionOf(x.first), undefined);
    assert.equal(x.to, "/app");
    assert.equal((await me(sessionOf(x))).schoolCode, A.code);
    assert.equal(c.requests.filter((q) => q.method === "POST").length, 1, "the code in the first address was never used");
  });

  test("a forged link can't sign somebody in as the attacker", async () => {
    c.account = "s2"; // the attacker's own code…
    const forged = c.portal(BACK);
    c.account = "s1"; // …opened in the victim's browser
    const first = await get(r.cleverBack, undefined, forged);
    const x = await get(r.cleverBack, first.cookie, c.agree(first.headers.get("location")));
    assert.equal((await me(sessionOf(x))).userName, "Ana Lee", "the victim is still themselves");
  });

  test("somebody HallTempo doesn't know, or at two schools, gets an explanation", async () => {
    assert.equal((await open("t9")).to, "/app?problem=not-linked&with=clever", "their school isn't in HallTempo");
    c.users.push(student("s7", "New", "Kid", "9"));
    assert.equal((await open("s7")).to, `/app?school=${A.code}&problem=not-linked&with=clever`, "their school is, they aren't yet");
    await sql.run("INSERT INTO identities (school_id, provider, subject, user_id, created_at) SELECT school_id, 'clever', 's1', id, 1 FROM users WHERE school_id = ? AND email = 'student@bbb-1.test'", B.schoolId);
    assert.equal((await open("s1")).to, "/app?problem=which-school&with=clever");
    await sql.run("DELETE FROM identities WHERE school_id = ?", B.schoolId);
  });

  test("a browser without cookies doesn't go round in circles", async () => {
    c.account = "s1";
    const first = await get(r.cleverBack, undefined, c.portal(BACK));
    assert.match((await get(r.cleverBack, undefined, c.agree(first.headers.get("location")))).headers.get("location"), /problem=expired/);
  });
});

describe("every night", () => {
  test("people who left lose access, new ones come in", async () => {
    await act(A.admin, { action: "apply", nightly: true, expect: { add: 1, change: 0, leave: 0 } }); // s7
    const cookie = sessionOf(await signIn("s1"));
    c.users = c.users.filter((u) => u.id !== "s1").concat(student("s8", "Late", "Comer", "10"));
    assert.deepEqual(await syncAll(getDb()), { done: 1, stopped: 0 });
    assert.equal((await me(cookie)).signedIn, false);
    assert.equal((await sql.one("SELECT count(*)::int AS n FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.school_id = ? AND u.name = 'Late Comer'", A.schoolId)).n, 1);
    assert.deepEqual([(await status()).runs[0].added, (await status()).runs[0].left], [1, 1]);
  });

  test("stops when Clever doesn't share the list any more, and says who can fix it", async () => {
    const before = await people(A.schoolId);
    c.districts.delete("d1");
    assert.deepEqual(await syncAll(getDb()), { done: 0, stopped: 1 });
    assert.equal(await people(A.schoolId), before);
    assert.match((await status()).connected.problem, /district administrator can check this in Clever/);
    c.districts.set("d1", "a-new-key-after-rotation");
    assert.deepEqual(await syncAll(getDb()), { done: 1, stopped: 0 }, "a changed key needs nobody");
    assert.equal((await status()).connected.problem, null);
  });

  test("stops when an empty or much shorter list comes", async () => {
    c.users.push(...Array.from({ length: 12 }, (_, i) => student(`x${i}`, "Many", `Kid${i}`, "9")));
    await syncAll(getDb());
    const [all, before] = [c.users, await people(A.schoolId)];
    c.users = all.filter((u) => !u.id.startsWith("x"));
    assert.deepEqual(await syncAll(getDb()), { done: 0, stopped: 1 });
    assert.equal(await people(A.schoolId), before);
    c.users = all;
  });

  test("Google and Clever can't both keep the list, or they would undo each other", async () => {
    await sql.run("INSERT INTO connections (school_id, provider, settings_json, account, connected_by, connected_at) VALUES (?, 'google', '{\"nightly\": true}', 'x', 'x', 1)", B.schoolId);
    const p = (await act(B.admin, { action: "preview", school: SOUTH })).data.plan;
    const x = await act(B.admin, { action: "apply", school: SOUTH, expect: { add: p.add.length, change: p.change.length, leave: 0 } });
    assert.equal(x.status, 409);
    assert.match(x.data.error, /Google already updates/);
  });
});

test("disconnecting signs out who came through Clever and forgets the choices", async () => {
  const cookie = sessionOf(await signIn("s5"));
  assert.ok((await me(cookie)).signedIn);
  assert.equal((await act(A.admin, { action: "disconnect", password: "wrong-password-1" })).status, 403);
  assert.deepEqual((await act(A.admin, { action: "disconnect", password: PASSWORD })).data, { ok: true, revoked: true });
  assert.equal((await me(cookie)).signedIn, false);
  assert.equal((await status()).connected, null);
  assert.equal((await start(A.code)).status, 409);
  const log = (await get(r.access, A.admin)).data.events.map((e) => `${e.type} ${e.target}`);
  assert.ok(log.includes("connection.on Clever") && log.includes("connection.off Clever"));
});

test("reconnecting keeps the chosen school only for someone who may choose it", async () => {
  await connect(A, "a1");
  await bring(A.admin);
  assert.equal((await status()).connected.school, NORTH);
  await connect(A, "a2");
  assert.equal((await status()).connected.school, NORTH, "a district administrator may");
  c.users.push(person("a4", "Sue", "South", "sue@clv.test", { staff: { schools: [SOUTH] } }));
  await connect(A, "a4");
  assert.equal((await status()).connected.school, null, "staff at another school may not");
});
