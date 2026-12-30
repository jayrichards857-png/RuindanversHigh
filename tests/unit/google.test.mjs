// Signing in with Google and bringing people in from Google Workspace, against
// a stand-in for Google (tests/fake-google.mjs). It proves HallTempo follows the
// rules and refuses forged answers. It does not prove the real Google agrees.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";
import { CLIENT, fakeGoogle } from "../fake-google.mjs";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const g = await fakeGoogle();
Object.assign(process.env, { REALPASS_TEST_GOOGLE: g.url, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret, REALPASS_SECRET_KEY: randomBytes(32).toString("base64") });
const app = await openApp();
after(app.cleanup);
after(g.close);
const { routes: r, sql, getDb } = app;
const { forgetKeys, standIn } = await import("@/server/oidc");
const { syncAll } = await import("@/server/connections");
const { suggestChoice } = await import("@/lib/providers");
const { google, googleIsStandIn } = await import("@/server/google");
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");

const jar = (...parts) => parts.filter(Boolean).join("; ");
const BOSS = { sub: "100", email: "it@aaa-1.test", hd: "aaa-1.test", admin: true };
const get = (route, cookie, url) => call(route, { method: "GET", cookie, url });
/** Whole trip to Google and back. `tamper` may change the address or the cookie on the way. */
async function trip(startResponse, account, { odd = {}, cookie, tamper = (x) => x } = {}) {
  assert.equal(startResponse.status, 200, JSON.stringify(startResponse.data));
  g.account = account;
  g.odd = odd;
  const step = tamper({ url: g.agree(startResponse.data.url), flow: startResponse.cookie });
  const x = await get(r.googleBack, jar(step.flow, cookie), step.url);
  return { ...x, to: x.headers.get("location") };
}
const start = (code) => call(r.start, { body: { provider: "google", code } });
const signIn = async (account, options, code = A.code) => trip(await start(code), account, options);
const connect = async (school, account, options = {}, people = true) => trip(await call(r.connections, { cookie: school.admin, body: { action: "connect", provider: "google", people, password: PASSWORD } }), account, { cookie: school.admin, ...options });
const act = (cookie, body) => call(r.connections, { cookie, body: { provider: "google", ...body } });
const status = async (cookie = A.admin) => (await get(r.connections, cookie)).data.google;
const me = async (cookie) => (await get(r.session, cookie)).data;
const sessionOf = (x) => x.setCookie.find((c) => c.startsWith("rp_session="))?.split(";")[0];
const user = (id, first, last, folder, more = {}) => ({ id, primaryEmail: `${last.toLowerCase()}@aaa-1.test`, name: { givenName: first, familyName: last }, orgUnitPath: folder, suspended: false, archived: false, ...more });

beforeEach(() => {
  g.trouble = [];
  g.odd = {};
});

describe("before Google is connected", () => {
  test("the sign-in page doesn't offer it and it can't be started", async () => {
    const found = await get(r.lookup, undefined, `http://localhost:3000/api/schools/lookup?code=${A.code}`);
    assert.deepEqual(found.data.signInWith, []);
    assert.equal((await start(A.code)).status, 409);
    assert.equal((await start("NOPE-1")).status, 409, "same answer for a school that doesn't exist");
    assert.equal((await start("RPS-DEMO-1042")).status, 409);
  });

  test("only an administrator can connect, with their password", async () => {
    const body = { action: "connect", provider: "google", people: false, password: PASSWORD };
    assert.equal((await call(r.connections, { cookie: A.teacher, body })).status, 403);
    assert.equal((await call(r.connections, { cookie: A.student, body })).status, 403);
    assert.equal((await call(r.connections, { body })).status, 401);
    assert.equal((await call(r.connections, { cookie: A.admin, body: { ...body, password: "wrong-password-1" } })).status, 403);
    assert.equal((await call(r.connections, { cookie: A.admin, body, headers: { "x-realpass": "" } })).status, 403);
    for (const c of [A.teacher, A.student]) assert.equal((await get(r.connections, c)).status, 403);
    assert.equal((await status()).connected, null);
  });

  test("a wrong setting can't send sign-ins to another computer", () => {
    for (const bad of ["https://evil.example", "http://localhost.evil.example:80", "http://127.0.0.1.evil.example:1", "http://localhost:1/x", "http://user@localhost:1", ""]) assert.equal(standIn(bad), null, bad);
    process.env.REALPASS_PUBLIC_URL = "https://pass.example.org";
    assert.equal(googleIsStandIn(), false, "never on a server with a real address");
    assert.equal(google().authorize, "https://accounts.google.com/o/oauth2/v2/auth");
    delete process.env.REALPASS_PUBLIC_URL;
    assert.equal(googleIsStandIn(), true);
  });
});

describe("connecting", () => {
  test("refuses what isn't good enough, and keeps nothing", async () => {
    assert.match((await connect(A, { sub: "1", email: "pat@gmail.test" })).to, /connection=personal/);
    assert.match((await connect(A, BOSS, { odd: { deny: true } })).to, /connection=cancelled/);
    assert.match((await connect(A, BOSS, { odd: { untick: true } })).to, /connection=not-allowed/);
    assert.match((await connect(A, { ...BOSS, admin: false })).to, /connection=not-admin/);
    assert.match((await connect(A, BOSS, { odd: { noRefresh: true } })).to, /connection=no-access/);
    assert.match((await connect(A, BOSS, { cookie: B.admin })).to, /connection=expired/, "another administrator's browser");
    assert.match((await connect(A, BOSS, { cookie: undefined })).to, /connection=expired/, "signed out meanwhile");
    assert.equal((await status()).connected, null);
    assert.equal(g.revoked.length, 3, "access that isn't used is given back"); // personal, unticked, not an administrator
  });

  test("saves the domain Google vouches for and an encrypted token", async () => {
    const x = await connect(A, BOSS);
    assert.equal(x.status, 303);
    assert.equal(x.to, "/app?connection=ok&with=google#preferences");
    const s = await status();
    assert.deepEqual([s.connected.domains, s.connected.account, s.connected.people, s.connected.signIn], [["aaa-1.test"], BOSS.email, true, true]);
    const row = await sql.one("SELECT * FROM connections WHERE school_id = ?", A.schoolId);
    assert.match(row.refresh_token, /^v1\./);
    assert.ok(!JSON.stringify(s).includes("v1.") && !JSON.stringify(s).includes("1//"), "tokens never leave the server");
    assert.equal(await sql.one("SELECT 1 FROM connections WHERE school_id = ?", B.schoolId), undefined);
    assert.equal((await get(r.connections, B.admin)).data.google.connected, null);
    const asked = new URL((await call(r.connections, { cookie: A.admin, body: { action: "connect", provider: "google", people: false, password: PASSWORD } })).data.url).searchParams;
    assert.equal(asked.get("scope"), "openid email profile", "sign-in alone asks for nothing else");
  });
});

describe("signing in", () => {
  const TEA = { sub: "201", email: "teacher@aaa-1.test", hd: "aaa-1.test" };

  test("someone with a password types it once; from then on Google is enough", async () => {
    const x = await signIn(TEA);
    assert.equal(x.to, "/app?school=AAA-1&link=google");
    assert.equal(sessionOf(x), undefined, "not in yet");
    const note = x.setCookie.find((c) => c.startsWith("rp_link=")).split(";")[0];
    assert.ok(!decodeURIComponent(note).includes("teacher@"), "the note can't be read");
    assert.equal((await call(r.linkIt, { cookie: note, body: { password: "wrong-password-1" } })).status, 401);
    assert.equal((await call(r.linkIt, { cookie: "rp_link=v1.x.y", body: { password: PASSWORD } })).status, 410);
    assert.equal((await call(r.linkIt, { body: { password: PASSWORD } })).status, 410);
    const ok = await call(r.linkIt, { cookie: note, body: { password: PASSWORD } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal((await call(r.linkIt, { cookie: note, body: { password: PASSWORD } })).status, 409, "linking happens once");
    const again = await signIn(TEA);
    assert.equal(again.to, "/app");
    assert.equal((await me(sessionOf(again))).signedIn, true);
    assert.match(again.setCookie.find((c) => c.startsWith("rp_session=")), /HttpOnly; SameSite=Lax/);
    // Their address changed at Google: still the same person.
    assert.equal((await signIn({ ...TEA, email: "new.name@aaa-1.test" })).to, "/app");
  });

  test("the address given to a new person doesn't open the old one's account", async () => {
    assert.match((await signIn({ ...TEA, sub: "999" })).to, /problem=other-account/);
  });

  test("nobody gets in who isn't at the school", async () => {
    assert.match((await signIn({ sub: "5", email: "stranger@aaa-1.test", hd: "aaa-1.test" })).to, /problem=no-account/);
    await A.invite({ email: "soon@aaa-1.test", role: "monitor", name: "Soon Here" });
    assert.match((await signIn({ sub: "9", email: "soon@aaa-1.test", hd: "aaa-1.test" })).to, /problem=invited/);
    assert.match((await signIn({ sub: "6", email: "student@aaa-1.test" })).to, /problem=personal/, "a personal account that uses the school address");
    assert.match((await signIn({ sub: "7", email: "student@other.test", hd: "other.test" })).to, /problem=other-domain/);
    assert.match((await signIn({ sub: "8", email: "student@aaa-1.test", hd: "aaa-1.test" }, { odd: { claims: { email_verified: false } } })).to, /problem=no-account/);
    assert.equal((await start(B.code)).status, 409, "the other school hasn't connected");
  });

  test("a sign-in for one school can't be finished at another", async () => {
    await connect(B, { sub: "300", email: "it@bbb-1.test", hd: "bbb-1.test", admin: true });
    const x = await signIn(TEA, {}, B.code);
    assert.match(x.to, /school=BBB-1&problem=other-domain/);
    const linkedAtB = await signIn({ ...TEA, hd: "bbb-1.test" }, {}, B.code);
    assert.match(linkedAtB.to, /problem=no-account/, "a link at school A says nothing at school B");
  });

  test("answers that this browser didn't ask for are refused", async () => {
    for (const [name, tamper] of Object.entries({
      "no cookie": (s) => ({ ...s, flow: undefined }),
      "another state": (s) => ({ ...s, url: s.url.replace(/state=[^&]+/, "state=abc") }),
      "no state": (s) => ({ ...s, url: s.url.replace(/state=[^&]+&?/, "") }),
      "a changed cookie": (s) => ({ ...s, flow: `${s.flow.slice(0, -3)}AAA` }),
    })) {
      const x = await signIn(TEA, { tamper });
      assert.match(x.to, /^\/app\?problem=expired/, name);
      assert.equal(sessionOf(x), undefined, name);
    }
    // Somebody else's one-time code, used in this browser.
    g.account = TEA;
    const theirs = new URL(g.agree((await start(A.code)).data.url)).searchParams.get("code");
    const x = await signIn(TEA, { tamper: (s) => ({ ...s, url: s.url.replace(/code=[^&]+/, `code=${theirs}`) }) });
    assert.match(x.to, /problem=expired/, "PKCE: the code belongs to another browser");
  });

  test("a code works once", async () => {
    const s = await start(A.code);
    g.account = TEA;
    const url = g.agree(s.data.url);
    assert.equal((await get(r.googleBack, s.cookie, url)).headers.get("location"), "/app");
    assert.match((await get(r.googleBack, s.cookie, url)).headers.get("location"), /problem=expired/);
  });

  test("forged or stale statements are refused", async () => {
    const late = Math.floor(Date.now() / 1000) - 7200;
    for (const [name, odd] of Object.entries({
      signature: { badSignature: true },
      "no signature": { alg: "none" },
      "another method": { alg: "HS256" },
      issuer: { claims: { iss: "https://evil.example" } },
      "another app": { claims: { aud: "someone-else" } },
      "several apps": { claims: { aud: [CLIENT.id, "someone-else"] } },
      expired: { claims: { exp: late, iat: late - 60 } },
      nonce: { claims: { nonce: "replayed" } },
      "no person": { claims: { sub: "" } },
    })) {
      const x = await signIn(TEA, { odd });
      assert.match(x.to, /problem=unavailable/, name);
      assert.equal(sessionOf(x), undefined, name);
    }
  });

  test("Google changing its keys is no problem", async () => {
    g.newKey();
    forgetKeys(); // the server asks again by itself after a minute
    assert.equal((await signIn(TEA)).to, "/app");
  });

  test("two-step sign-in still applies", async () => {
    const { totpCode, stepAt } = await import("@/server/totp");
    const cookie = sessionOf(await signIn(TEA));
    const begun = await call(r.twoStep, { cookie, body: { action: "start", password: PASSWORD } });
    assert.equal(begun.status, 200, JSON.stringify(begun.data));
    const code = (ahead = 0) => totpCode(begun.data.secret.replace(/ /g, ""), stepAt(Date.now()) + ahead);
    const on = await call(r.twoStep, { cookie, body: { action: "confirm", code: code() } });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    const x = await signIn(TEA);
    assert.match(x.to, /^\/app\?school=AAA-1#step=/);
    assert.equal(sessionOf(x), undefined);
    const challenge = x.to.split("#step=")[1];
    assert.equal((await call(r.verify, { body: { challenge, code: "000000" } })).status, 401);
    const done = await call(r.verify, { body: { challenge, code: code(1) } });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal((await sql.one("SELECT via FROM sessions ORDER BY created_at DESC LIMIT 1")).via, "google");
  });

  test("a removed person can't come in through Google", async () => {
    const gone = await A.join(await A.invite({ email: "gone@aaa-1.test", role: "monitor", name: "Gone Soon" }), "Gone Soon");
    const G = { sub: "202", email: "gone@aaa-1.test", hd: "aaa-1.test" };
    const note = (await signIn(G)).setCookie.find((c) => c.startsWith("rp_link=")).split(";")[0];
    assert.equal((await call(r.linkIt, { cookie: note, body: { password: PASSWORD } })).status, 200);
    const id = (await get(r.members, A.admin)).data.members.find((m) => m.email === G.email).id;
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id } })).status, 200);
    assert.match((await signIn(G)).to, /problem=no-account/);
    assert.equal((await me(gone)).signedIn, false);
    // Invited again, perhaps a different person with the same address: the old link is gone.
    await A.join(await A.invite({ email: G.email, role: "monitor", name: "Someone New" }), "Someone New");
    assert.match((await signIn(G)).to, /link=google/);
  });

  test("your own link can be taken off, unless it is the only way in", async () => {
    const mine = await call(r.login, { body: { code: B.code, email: B.email("teacher"), password: PASSWORD } });
    const T = { sub: "310", email: B.email("teacher"), hd: "bbb-1.test" };
    const note = (await signIn(T, {}, B.code)).setCookie.find((c) => c.startsWith("rp_link=")).split(";")[0];
    assert.equal((await call(r.linkIt, { cookie: note, body: { password: PASSWORD } })).status, 200);
    assert.equal((await call(r.unlink, { cookie: mine.cookie, body: { provider: "google", password: "wrong-password-1" } })).status, 403);
    assert.equal((await call(r.unlink, { cookie: mine.cookie, body: { provider: "google", password: PASSWORD } })).status, 200);
    assert.match((await signIn(T, {}, B.code)).to, /link=google/);
  });
});

describe("bringing people in", () => {
  const TEACHERS = "/Staff/Teachers";
  const NINE = "/Students/Grade 9";
  const folders = { [TEACHERS]: "teacher", [NINE]: "9" };
  const setUsers = () =>
    (g.users = [
      user("201", "Teacher", "Teacher", TEACHERS), // already here and linked
      user("401", "Rosa", "Diaz", TEACHERS),
      user("402", "Ana", "Lee", NINE),
      user("403", "Sam", "Park", NINE),
      user("404", "Left", "Already", NINE, { suspended: true }),
      user("405", "Old", "Archive", NINE, { archived: true }),
      user("406", "Cook", "Kitchen", "/Staff/Kitchen"),
    ]);
  const plan = async (body = { folders }) => {
    const x = await act(A.admin, { action: "preview", ...body });
    assert.equal(x.status, 200, JSON.stringify(x.data));
    return x.data;
  };
  const expectOf = (p) => ({ add: p.plan.add.length, change: p.plan.change.length, leave: p.plan.leave.length });
  const apply = async (body = {}) => act(A.admin, { action: "apply", folders, expect: expectOf(await plan({ folders, ...body })), ...body });

  test("shows the folders with a suggestion, and changes nothing", async () => {
    setUsers();
    const p = await plan({});
    assert.deepEqual(p.folders, [{ path: "/Staff/Kitchen", people: 1, suggestion: null }, { path: TEACHERS, people: 2, suggestion: "teacher" }, { path: NINE, people: 2, suggestion: "9" }]);
    assert.deepEqual([p.plan.add.length, p.plan.leave.length], [0, 0], "nothing is chosen yet");
    const q = await plan();
    assert.deepEqual(q.plan.add.map((l) => l.name).sort(), ["Ana Lee", "Rosa Diaz", "Sam Park"], "no suspended or archived accounts, nobody from other folders");
    assert.equal((await get(r.members, A.admin)).data.members.some((m) => m.email === "lee@aaa-1.test"), false);
  });

  test("is for administrators, and only for their own school", async () => {
    for (const action of ["preview", "apply", "disconnect", "sign-in"]) {
      assert.equal((await act(A.teacher, { action, folders })).status, 403, action);
      assert.equal((await act(A.student, { action, folders })).status, 403, action);
    }
    assert.equal((await act(A.admin, { action: "preview", folders: { [NINE]: "admin" } })).status, 400, "a folder can't make administrators");
    assert.equal((await act(A.admin, { action: "preview", inside: "nowhere" })).status, 400);
  });

  test("does what was shown, and they can sign in with Google right away", async () => {
    assert.equal((await act(A.admin, { action: "apply", folders, expect: { add: 1, change: 0, leave: 0 } })).status, 409);
    const x = await apply();
    assert.equal(x.status, 200, JSON.stringify(x.data));
    const ana = await signIn({ sub: "402", email: "lee@aaa-1.test", hd: "aaa-1.test" });
    assert.equal(ana.to, "/app", "no password needed: her account came from Google");
    const snap = (await get(r.state, sessionOf(ana))).data.snapshot;
    assert.equal(snap.session.role, "student");
    assert.equal(snap.session.schoolCode, A.code);
    assert.equal((await status()).runs[0].added, 3);
    assert.equal((await plan()).plan.same, 4);
  });

  test("works through pages and waits when Google asks it to slow down", async () => {
    g.pageSize = 2;
    g.trouble = [429, 403];
    assert.equal((await plan()).plan.same, 4);
    g.pageSize = 500;
  });

  test("half a list is never used", async () => {
    g.pageSize = 2;
    let n = 0;
    const real = g.trouble;
    g.trouble = { shift: () => (++n > 1 ? 503 : undefined) };
    const x = await act(A.admin, { action: "preview", folders });
    assert.equal(x.status, 502);
    assert.match(x.data.error, /Nothing was changed/);
    g.trouble = real;
    g.pageSize = 500;
  });

  test("only looks inside the chosen folder", async () => {
    g.users.push(user("900", "Other", "School", "/Students2/Grade 9"));
    const p = await plan({ folders, inside: "/Students" });
    assert.deepEqual(p.folders.map((f) => f.path), [NINE]);
    assert.equal(g.requests.at(-1).query.query, "orgUnitPath='/Students'");
    g.users.pop();
  });

  test("the nightly update takes away people who left, brings in new ones, and respects a removal by hand", async () => {
    assert.equal((await apply({ nightly: true })).status, 200);
    const sam = (await get(r.members, A.admin)).data.members.find((m) => m.email === "park@aaa-1.test");
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id: sam.id } })).status, 200);
    g.users = g.users.filter((u) => u.id !== "401");
    g.users.push(user("410", "New", "Kid", NINE));
    assert.deepEqual(await syncAll(getDb()), { done: 1, stopped: 0 });
    const emails = (await get(r.members, A.admin)).data.members.map((m) => m.email);
    assert.ok(emails.includes("kid@aaa-1.test"));
    assert.ok(!emails.includes("diaz@aaa-1.test"), "no longer at the school");
    assert.ok(!emails.includes("park@aaa-1.test"), "an administrator removed them");
    assert.ok(emails.includes(A.email("student")) && emails.includes(A.email("admin")), "people Google never listed stay");
    assert.equal((await status()).runs[0].by, "Automatic");
  });

  test("stops when suspiciously many would leave", async () => {
    for (let i = 0; i < 12; i++) g.users.push(user(`5${i}`, "Kid", `Num${i}`, NINE));
    assert.deepEqual(await syncAll(getDb()), { done: 1, stopped: 0 });
    const all = g.users;
    g.users = all.slice(0, 1);
    assert.deepEqual(await syncAll(getDb()), { done: 0, stopped: 1 });
    assert.match((await status()).connected.problem, /nothing was changed/);
    assert.ok((await get(r.members, A.admin)).data.members.some((m) => m.email === "num3@aaa-1.test"), "still here");
    const p = await plan();
    assert.equal(p.tooMany, true);
    assert.equal((await act(A.admin, { action: "apply", folders, expect: expectOf(p) })).status, 409, "a person has to say that it is right");
    g.users = all;
    await syncAll(getDb());
    assert.equal((await status()).connected.problem, null);
  });

  test("a new encryption key can be put in place", async () => {
    const { connect: open } = await import("@/server/db");
    const { changeKey } = await import("@/server/secrets");
    const before = process.env.REALPASS_SECRET_KEY;
    Object.assign(process.env, { REALPASS_SECRET_KEY_OLD: before, REALPASS_SECRET_KEY: randomBytes(32).toString("base64") });
    const owner = open(app.database.admin, { max: 1 });
    assert.ok((await changeKey(owner)) >= 2);
    await owner.close();
    delete process.env.REALPASS_SECRET_KEY_OLD;
    assert.ok((await plan()).plan.same > 0);
  });

  test("access taken back at Google is explained", async () => {
    g.takeBack();
    const x = await act(A.admin, { action: "preview", folders });
    assert.equal(x.status, 409);
    assert.match(x.data.error, /Connect again/);
    assert.match((await status()).connected.problem, /Connect again/);
  });
});

describe("turning it off", () => {
  test("sign-in can be off while the rest stays", async () => {
    assert.equal((await act(A.admin, { action: "sign-in", on: false })).status, 200);
    assert.equal((await start(A.code)).status, 409);
    assert.equal((await act(A.admin, { action: "sign-in", on: true })).status, 200);
  });

  test("disconnecting gives the access back and signs out who came through it", async () => {
    await connect(A, BOSS);
    const ana = sessionOf(await signIn({ sub: "402", email: "lee@aaa-1.test", hd: "aaa-1.test" }));
    assert.equal((await me(ana)).signedIn, true);
    assert.equal((await act(A.admin, { action: "disconnect", password: "wrong-password-1" })).status, 403);
    const n = g.revoked.length;
    const x = await act(A.admin, { action: "disconnect", password: PASSWORD });
    assert.deepEqual(x.data, { ok: true, revoked: true });
    assert.equal(g.revoked.length, n + 1);
    assert.equal((await me(ana)).signedIn, false);
    assert.equal((await status()).connected, null);
    assert.equal((await start(A.code)).status, 409);
    const log = (await get(r.access, A.admin)).data.events.map((e) => e.type);
    for (const t of ["connection.on", "connection.off", "account.linked", "member.added"]) assert.ok(log.includes(t), t);
  });
});

test("folder names are only guessed when they are clear", () => {
  const now = new Date("2026-12-22T00:00:00Z"); // school year 2026–27
  const guess = (p) => suggestChoice(p, now);
  assert.deepEqual(["/Students/Class of 2027", "/S/2028", "/S/2029", "/S/2030", "/S/2031", "/S/2026"].map(guess), ["12", "11", "10", "9", null, null]);
  assert.deepEqual(["/x/Grade 9", "/x/10th Grade", "/x/Seniors", "/x/Faculty", "/x/Room 109", "/", "/Staff"].map(guess), ["9", "10", "12", "teacher", null, null, null]);
});
