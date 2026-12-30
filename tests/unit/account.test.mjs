// Your own account: passwords, reset links, two-step sign-in, sessions, email.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, test } from "node:test";
import { PASSWORD, call, mailCatcher, newSchool, openApp } from "./helpers.mjs";

process.env.REALPASS_SECRET_KEY = randomBytes(32).toString("base64");
const app = await openApp();
const mail = await mailCatcher();
const { routes: r, sql } = app;
const [A, B] = await Promise.all([newSchool(app, "AAA-1"), newSchool(app, "BBB-1")]);
after(async () => {
  await app.cleanup();
  await mail.close();
});

const { one, all, run } = sql;
const { passwordProblem } = await import("@/server/auth");
const { totpCode, stepAt } = await import("@/server/totp");
let n = 0;
const from = () => ({ "x-forwarded-for": `198.51.100.${n++ % 250}` });
const login = (s, who, password = PASSWORD, cookie) => call(r.login, { body: { code: s.code, email: s.email(who), password }, headers: from(), cookie });
const open = (cookie, headers) => call(r.state, { method: "GET", cookie, headers }).then((x) => x.status);
const member = (s, who) => one("SELECT m.id, m.user_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.school_id = ? AND u.email = ?", s.schoolId, s.email(who));
const help = (cookie, id, action, password = PASSWORD) => call(r.help, { cookie, body: { id, action, password }, headers: from() });
const events = async (s) => (await all("SELECT type, actor, target, detail FROM access_events WHERE school_id = ? ORDER BY id", s.schoolId)).map((e) => `${e.type}|${e.actor}|${e.target}`);

describe("choosing a password", () => {
  test("easy ones are refused, good ones are not", () => {
    const about = ["Jordan Rivera", "jrivera@lincoln.org", "Lincoln High School", "LHS-2027"];
    for (const p of ["short1", "Password123", "P@ssw0rd2026", "Welcome2026!", "qwerty123456", "1234567890a", "aaaaaaaaa1", "Rivera2026!!", "jordanrivera1", "Lincoln2027", "football12345", "letmein1234", "nonumbershere"]) assert.ok(passwordProblem(p, about), `${p} should be refused`);
    for (const p of ["correct-horse-9", "purple tiger lamp 4", "Xk29-fjQz-81", "myDogEats3Shoes", "лампа-река-снег-5"]) assert.equal(passwordProblem(p, about), null, `${p} should be fine`);
  });
});

describe("changing your password", () => {
  test("needs the current one, signs out other devices, and the old password stops working", async () => {
    const here = (await login(A, "teacher")).cookie;
    const elsewhere = (await login(A, "teacher")).cookie;
    const change = (password, next) => call(r.password, { cookie: here, body: { password, next }, headers: from() });
    assert.equal((await change("wrong-one-99", "brand new lamp 7")).status, 403);
    assert.equal((await change(undefined, "brand new lamp 7")).status, 403);
    assert.equal((await change(PASSWORD, "Password123")).status, 400);
    assert.equal((await change(PASSWORD, PASSWORD)).status, 400);
    assert.equal((await change(PASSWORD, "brand new lamp 7")).status, 200);
    assert.deepEqual([await open(here), await open(elsewhere), await open(A.teacher)], [200, 401, 401]);
    assert.equal((await login(A, "teacher")).status, 401);
    const again = await login(A, "teacher", "brand new lamp 7");
    assert.equal(again.status, 200);
    A.teacher = again.cookie;
    assert.ok((await events(A)).includes("password.changed|Teacher AAA-1|Teacher AAA-1"));
  });

  test("someone at an unlocked computer can't guess the current password forever", async () => {
    const s = [];
    for (let i = 0; i < 12; i++) s.push((await call(r.password, { cookie: B.teacher, body: { password: `wrong-${i}-aaaa`, next: "brand new lamp 7" }, headers: from() })).status);
    assert.equal(s.filter((x) => x === 403).length, 8);
    assert.equal(s.at(-1), 429);
  });
});

describe("reset links", () => {
  test("only administrators make them, after typing their own password, and only for their own school", async () => {
    const student = (await member(A, "student")).id;
    assert.equal((await help(A.teacher, student, "reset-link")).status, 403);
    assert.equal((await help(A.student, student, "reset-link")).status, 403);
    assert.equal((await help(A.admin, student, "reset-link", "not-my-password-1")).status, 403);
    assert.equal((await help(A.admin, (await member(B, "student")).id, "reset-link")).status, 404);
    assert.equal((await help(A.admin, (await member(A, "admin")).id, "reset-link")).status, 400);
    assert.equal((await one("SELECT count(*) AS n FROM account_tokens")).n, 0);
  });

  test("a link works once, ends every session, and does not sign in by itself", async () => {
    const id = (await member(A, "student")).id;
    const first = (await help(A.admin, id, "reset-link")).data.token;
    const token = (await help(A.admin, id, "reset-link")).data.token;
    assert.ok(!JSON.stringify(await all("SELECT * FROM account_tokens")).includes(token), "only a hash is stored");
    const use = (t, password = "quiet river stone 8") => call(r.reset, { body: { token: t, password }, headers: from() });
    assert.equal((await use(first)).status, 410, "a newer link replaces the older one");
    assert.equal((await call(r.resetPreview, { body: { token }, headers: from() })).data.email, A.email("student"));
    assert.equal((await use(token, "Password123")).status, 400);
    const both = await Promise.all([use(token), use(token, "other river stone 9")]);
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 410], "two people using it together: one wins");
    assert.ok(both.every((x) => !/rp_session=[^;]/.test(x.cookie ?? "")), "no session");
    assert.equal(await open(A.student), 401);
    const now = both[0].status === 200 ? "quiet river stone 8" : "other river stone 9";
    assert.equal((await login(A, "student")).status, 401);
    const ok = await login(A, "student", now);
    assert.equal(ok.status, 200);
    A.student = ok.cookie;
  });

  test("an expired link, a removed person's link and made-up links do nothing", async () => {
    const invited = await A.invite({ email: "leaver@aaa-1.test", role: "student", name: "Lee Aver", grade: 9, teacherId: A.teacherId });
    await A.join(invited, "Lee Aver");
    const id = (await one("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'leaver@aaa-1.test'")).id;
    const token = (await help(A.admin, id, "reset-link")).data.token;
    const use = () => call(r.reset, { body: { token, password: "quiet river stone 8" }, headers: from() });
    await run("UPDATE account_tokens SET expires_at = 1");
    assert.equal((await use()).status, 410);
    await run("UPDATE account_tokens SET expires_at = ?", Date.now() + 60_000);
    await call(r.removeMember, { cookie: A.admin, body: { id } });
    assert.equal((await use()).status, 410);
    const s = [];
    for (let i = 0; i < 32; i++) s.push((await call(r.reset, { body: { token: randomBytes(32).toString("base64url"), password: "quiet river stone 8" }, headers: { "x-forwarded-for": "203.0.113.9" } })).status);
    assert.equal(s[0], 410);
    assert.equal(s.at(-1), 429);
  });

  test("the server command helps a school whose only administrator is locked out", async () => {
    const { serverReset } = await import("@/server/account");
    const url = await serverReset(app.getDb(), "BBB-1", B.email("admin"), false);
    assert.equal((await call(r.resetPreview, { body: { token: url.split("token=")[1] }, headers: from() })).status, 200);
    await assert.rejects(serverReset(app.getDb(), "RPS-DEMO-1042", "x@y.test", false), /No real school/);
    assert.ok((await events(B)).includes("password.reset-link|HallTempo server command|Admin BBB-1"));
  });
});

describe("email", () => {
  const forgot = (code, email) => call(r.forgot, { body: { code, email }, headers: from() });
  test("without a mail account the server says so instead of pretending", async () => {
    const x = await forgot("BBB-1", B.email("student"));
    assert.equal(x.status, 503);
    assert.match(x.data.error, /administrator/);
    assert.equal((await call(r.lookup, { method: "GET", url: "http://localhost:3000/api/schools/lookup?code=BBB-1" })).data.emailReset, false);
    assert.equal((await call(r.invite, { cookie: B.admin, body: { email: "new@bbb-1.test", role: "admin", name: "New Admin" } })).data.emailed, false);
  });

  test("“Forgot password” gives everyone the same answer and emails only real accounts, at most 3 an hour", async () => {
    Object.assign(process.env, { SMTP_URL: mail.url, MAIL_FROM: "HallTempo <no-reply@realpass.test>" });
    const real = await forgot("BBB-1", B.email("student"));
    const nobody = await forgot("BBB-1", "nobody@bbb-1.test");
    const nowhere = await forgot("NO-SCHOOL", "nobody@bbb-1.test");
    assert.deepEqual([real.status, real.data], [nobody.status, nobody.data]);
    assert.deepEqual([real.status, real.data], [nowhere.status, nowhere.data]);
    const text = await mail.to(B.email("student"));
    const token = /reset#token=([\w-]+)/.exec(text)[1];
    assert.equal(await mail.to("nobody@bbb-1.test", 200), null);
    assert.equal((await call(r.reset, { body: { token, password: "quiet river stone 8" }, headers: from() })).status, 200);
    assert.match(await mail.to(B.email("student")), /was reset/, "the owner hears about it");
    B.student = (await login(B, "student", "quiet river stone 8")).cookie;
    for (let i = 0; i < 5; i++) await forgot("BBB-1", B.email("student"));
    await new Promise((d) => setTimeout(d, 300));
    assert.equal(mail.mails.filter((m) => m.includes("Reset your HallTempo password")).length, 2, "3 in total, counting the first");
    mail.mails.length = 0;
  });

  test("invitations are emailed, and a name can't add lines or HTML to the email", async () => {
    const x = await call(r.invite, { cookie: B.admin, body: { email: "eve@bbb-1.test", role: "admin", name: "Eve\r\nBcc: all@x.test <b>" } });
    assert.equal(x.data.emailed, true);
    const text = await mail.to("eve@bbb-1.test");
    assert.ok(text.includes(`invite#token=${x.data.token}`));
    assert.ok(!/^Bcc:/im.test(text));
    const id = (await member(B, "student")).id;
    await run("UPDATE users SET name = ? WHERE id = (SELECT user_id FROM memberships WHERE id = ?)", "<img src=x onerror=1>", id);
    await help(B.admin, id, "reset-link");
    const [, html] = (await mail.to(B.email("student"))).split(/content-type: text\/html/i);
    assert.ok(html.includes("onerror") && !html.includes("<img"), "shown as text, not as HTML");
  });

  test("a broken mail server doesn't stop the work", async () => {
    process.env.SMTP_URL = "smtp://127.0.0.1:1";
    const x = await call(r.invite, { cookie: B.admin, body: { email: "late@bbb-1.test", role: "admin", name: "Late Admin" } });
    assert.deepEqual([x.status, x.data.emailed], [201, false]);
    delete process.env.SMTP_URL;
  });
});

describe("two-step sign-in", () => {
  const act = (cookie, body) => call(r.twoStep, { cookie, body, headers: from() });
  const verify = (challenge, code) => call(r.verify, { body: { challenge, code }, headers: from() });
  const code = (secret, ahead = 0) => totpCode(secret.replace(/ /g, ""), stepAt(Date.now()) + ahead);
  const rewind = (s, who) => run("UPDATE users SET totp_last_step = 0 WHERE school_id = ? AND email = ?", s.schoolId, s.email(who));
  let secret;
  let codes;
  let used; // the code that turned it on

  test("the codes match the published examples (RFC 6238)", () => {
    const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    for (const [t, want] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]]) assert.equal(totpCode(key, stepAt(t * 1000)), want);
  });

  test("turning it on needs the password and a working code; the key is stored encrypted", async () => {
    assert.equal((await act(A.admin, { action: "start" })).status, 403);
    const x = await act(A.admin, { action: "start", password: PASSWORD });
    assert.equal(x.status, 200, JSON.stringify(x.data));
    secret = x.data.secret;
    assert.match(x.data.qr, /^<svg/);
    assert.equal((await act(A.admin, { action: "confirm", code: "000000" })).status, 400);
    assert.equal((await login(A, "admin")).data.needCode, undefined, "not on until a code worked");
    used = code(secret);
    codes = (await act(A.admin, { action: "confirm", code: used })).data.codes;
    assert.equal(codes.length, 10);
    const row = JSON.stringify(await one("SELECT * FROM users WHERE email = ?", A.email("admin")));
    assert.ok(!row.includes(secret.replace(/ /g, "")) && !row.includes(codes[0].replace(/-/g, "")) && !row.includes(codes[0]));
  });

  test("the password alone no longer opens anything", async () => {
    const x = await login(A, "admin");
    assert.equal(x.status, 200);
    assert.equal(x.data.needCode, true);
    assert.equal(x.cookie, null);
    assert.equal(await open(`rp_session=${x.data.challenge}`), 401);
    assert.equal((await call(r.reset, { body: { token: x.data.challenge, password: "quiet river stone 8" }, headers: from() })).status, 410, "it can't be used as a reset link");
    assert.equal((await verify(x.data.challenge, used)).status, 401, "the code used to turn it on can't be used again");
    await rewind(A, "admin");
    const now = code(secret);
    const both = await Promise.all([verify(x.data.challenge, now), verify(x.data.challenge, now)]);
    assert.deepEqual(both.map((y) => y.status).sort(), [200, 401], "a code works once");
    assert.equal(await open(both.find((y) => y.status === 200).cookie), 200);
  });

  test("a recovery code works once, and administrators see it was used", async () => {
    const use = async (c) => (await verify((await login(A, "admin")).data.challenge, c)).status;
    assert.equal(await use(codes[0].toUpperCase().replace(/-/g, " ")), 200);
    assert.equal(await use(codes[0]), 401);
    assert.ok((await events(A)).includes("two-step.recovery-used|Admin AAA-1|Admin AAA-1"));
  });

  test("wrong codes run out, whatever address they come from; an old challenge expires", async () => {
    const { challenge } = (await login(A, "admin")).data;
    const s = [];
    for (let i = 0; i < 12; i++) s.push((await verify(challenge, String(100000 + i))).status);
    assert.ok(s.filter((x) => x === 401).length <= 8);
    assert.equal(s.at(-1), 429);
    await run("DELETE FROM rate_limits");
    await run("UPDATE account_tokens SET expires_at = 1");
    assert.match((await verify(challenge, codes[1])).data.error, /too long/);
  });

  test("a school can require it: until it is set up, nothing else opens", async () => {
    const save = (s, cookie, signIn) => call(r.command, { cookie, body: { type: "update-settings", patch: { signIn }, reason: "Test" } });
    const rules = (twoStep) => ({ idleMinutes: { student: 120, teacher: 240, admin: 60 }, twoStep });
    assert.equal((await save(B, B.admin, rules("staff"))).status, 409, "an administrator without it could lock themselves out");
    assert.equal((await save(A, A.teacher, rules("staff"))).status, 403);
    assert.equal((await save(A, A.admin, rules("staff"))).status, 200);
    const blocked = await call(r.state, { method: "GET", cookie: A.teacher });
    assert.deepEqual([blocked.status, blocked.data.code], [403, "two-step-setup"]);
    assert.equal((await call(r.command, { cookie: A.teacher, body: { type: "mark-read", ids: [] } })).status, 403);
    assert.equal(await open(A.student), 200, "students are not asked");
    assert.equal((await call(r.account, { method: "GET", cookie: A.teacher })).data.twoStep.required, true);
    const x = await act(A.teacher, { action: "start", password: "brand new lamp 7" });
    assert.equal((await act(A.teacher, { action: "confirm", code: code(x.data.secret) })).status, 200);
    assert.equal(await open(A.teacher), 200);
  });

  test("someone who must have it can't turn it off for themselves", async () => {
    const x = await act(A.teacher, { action: "off", password: "brand new lamp 7" });
    assert.equal(x.status, 409);
    assert.match(x.data.error, /requires two-step/);
    assert.ok((await one("SELECT totp_since FROM users WHERE school_id = ? AND email = ?", A.schoolId, A.email("teacher"))).totp_since);
  });

  test("a new school requires it of administrators from the first one on, and of nobody else", async () => {
    const { createRealSchool } = await import("@/server/schools");
    const make = async (code) => {
      const { inviteToken } = await createRealSchool(app.getDb(), { name: `${code} High`, code, timezone: "UTC", adminEmail: "first@new.test", adminName: "First Admin" });
      return (await call(r.accept, { body: { token: inviteToken, name: "First Admin", password: PASSWORD }, headers: from() })).cookie;
    };
    const admin = await make("NEW-1");
    for (const route of [r.state, r.members, r.access, r.connections]) {
      const x = await call(route, { method: "GET", cookie: admin });
      assert.deepEqual([x.status, x.data.code], [403, "two-step-setup"]);
    }
    assert.equal((await call(r.invite, { cookie: admin, body: { email: "x@new.test", role: "teacher", name: "X" } })).status, 403);
    const x = await act(admin, { action: "start", password: PASSWORD });
    assert.equal((await act(admin, { action: "confirm", code: code(x.data.secret) })).status, 200);
    assert.equal(await open(admin), 200);
    const made = await call(r.invite, { cookie: admin, body: { email: "t@new.test", role: "teacher", name: "Tea Cher", title: "Ms.", subject: "Math", room: "1", floor: 1 } });
    const teacher = (await call(r.accept, { body: { token: made.data.token, name: "Tea Cher", password: PASSWORD }, headers: from() })).cookie;
    assert.equal(await open(teacher), 200, "teachers are not asked");

    // A server without the key can't ask for codes. Nobody may be locked out by that.
    const key = process.env.REALPASS_SECRET_KEY;
    delete process.env.REALPASS_SECRET_KEY;
    const without = await make("NEW-2");
    assert.equal(await open(without), 200);
    process.env.REALPASS_SECRET_KEY = key;
    assert.equal(await open(without), 403, "as soon as the server can, it does");
  });

  test("an administrator can turn it off for a lost phone; nobody else can", async () => {
    const id = (await member(A, "teacher")).id;
    assert.equal((await help(A.student, id, "two-step-off")).status, 403);
    assert.equal((await help(B.admin, id, "two-step-off")).status, 404);
    assert.equal((await help(A.admin, id, "two-step-off")).status, 200);
    assert.equal(await open(A.teacher), 401, "signed out");
    const x = await login(A, "teacher", "brand new lamp 7");
    assert.equal(x.data.needCode, undefined);
    A.teacher = x.cookie;
    assert.ok((await events(A)).includes("two-step.off|Admin AAA-1|Teacher AAA-1"));
  });

  test("without a server key it can't be turned on, and says why", async () => {
    const key = process.env.REALPASS_SECRET_KEY;
    delete process.env.REALPASS_SECRET_KEY;
    const x = await act(B.student, { action: "start", password: "quiet river stone 8" });
    process.env.REALPASS_SECRET_KEY = key;
    assert.equal(x.status, 503);
    assert.match(x.data.error, /REALPASS_SECRET_KEY/);
  });

  test("a stored key can't be moved to another account, and an old server key still opens it", async () => {
    const { encryptSecret, decryptSecret } = await import("@/server/secrets");
    const sealed = encryptSecret("hello", "user-1");
    assert.throws(() => decryptSecret(sealed, "user-2"));
    process.env.REALPASS_SECRET_KEY_OLD = process.env.REALPASS_SECRET_KEY;
    process.env.REALPASS_SECRET_KEY = randomBytes(32).toString("base64");
    assert.equal(decryptSecret(sealed, "user-1"), "hello");
    process.env.REALPASS_SECRET_KEY = process.env.REALPASS_SECRET_KEY_OLD;
  });
});

describe("where you are signed in", () => {
  const list = async (cookie) => (await call(r.account, { method: "GET", cookie })).data.sessions;
  test("people see and end only their own sign-ins", async () => {
    const other = (await call(r.login, { body: { code: "BBB-1", email: B.email("student"), password: "quiet river stone 8" }, headers: { ...from(), "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1" } })).cookie;
    const mine = await list(B.student);
    assert.ok(mine.length >= 2 && mine.filter((s) => s.current).length === 1);
    assert.ok(mine.some((s) => s.device === "Safari on iPhone"));
    assert.ok(mine.every((s) => !s.network || s.network.endsWith(".x")), "no full addresses");
    const admins = (await list(B.admin))[0].id;
    assert.equal((await call(r.sessions, { cookie: B.student, body: { id: admins } })).status, 404);
    assert.equal((await call(r.sessions, { cookie: B.student, body: { id: mine.find((s) => s.device.includes("iPhone")).id } })).status, 200);
    assert.deepEqual([await open(other), await open(B.student), await open(B.admin)], [401, 200, 200]);
    const more = (await login(B, "student", "quiet river stone 8")).cookie;
    await call(r.sessions, { cookie: B.student, body: {} });
    assert.deepEqual([await open(more), await open(B.student)], [401, 200]);
  });

  test("an administrator can sign someone out everywhere", async () => {
    const id = (await member(B, "student")).id;
    assert.equal((await help(B.admin, id, "sign-out")).status, 200);
    assert.equal(await open(B.student), 401);
    assert.equal((await help(A.admin, id, "sign-out")).status, 404);
  });

  test("a screen left open signs out; only a person's activity keeps it open", async () => {
    const ago = (min) => run("UPDATE sessions SET last_seen_at = ? WHERE school_id = ?", Date.now() - min * 60_000, B.schoolId);
    await ago(59);
    assert.equal(await open(B.admin), 200);
    const seen = async () => (await one("SELECT max(last_seen_at) AS t FROM sessions WHERE school_id = ?", B.schoolId)).t;
    assert.ok(Date.now() - (await seen()) > 58 * 60_000, "refreshing by itself doesn't count");
    assert.equal(await open(B.admin, { "x-realpass-active": "1" }), 200);
    assert.ok(Date.now() - (await seen()) < 5000);
    await ago(61);
    assert.equal(await open(B.admin, { "x-realpass-active": "1" }), 401, "one hour for administrators");
  });

  test("demo accounts have none of this", async () => {
    const demo = (await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "admin" }, headers: from() })).cookie;
    assert.equal((await call(r.account, { method: "GET", cookie: demo })).status, 403);
    for (const [route, body] of [[r.password, { password: "x", next: "quiet river stone 8" }], [r.sessions, {}], [r.twoStep, { action: "start" }]]) assert.equal((await call(route, { cookie: demo, body })).status, 403);
    const m = (await call(r.members, { method: "GET", cookie: demo })).data.members[0];
    assert.equal((await help(demo, m.id, "sign-out")).status, 403);
  });
});

describe("keys and passwords of the server itself", () => {
  test("a new REALPASS_SECRET_KEY takes over every stored secret, and the old one can go", async () => {
    const { changeKey, decryptSecret, encryptSecret } = await import("@/server/secrets");
    const { connect } = await import("@/server/db");
    const old = process.env.REALPASS_SECRET_KEY;
    delete process.env.REALPASS_SECRET_KEY_OLD;
    const id = (await one("SELECT user_id FROM memberships WHERE school_id = ? AND role = 'teacher'", A.schoolId)).user_id;
    await run("UPDATE users SET totp_pending = ? WHERE id = ?", encryptSecret("KEEPME", id), id);
    const owner = connect(app.database.admin, { max: 1 });
    try {
      Object.assign(process.env, { REALPASS_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") });
      await assert.rejects(changeKey(owner), /doesn't have/, "nothing is lost when the old key is missing");
      process.env.REALPASS_SECRET_KEY_OLD = old;
      assert.ok((await changeKey(owner)) >= 1);
      delete process.env.REALPASS_SECRET_KEY_OLD;
      const kept = await one("SELECT totp_pending FROM users WHERE id = ?", id);
      assert.equal(decryptSecret(kept.totp_pending, id), "KEEPME");
      assert.equal(await changeKey(owner), 0);
    } finally {
      await owner.close();
      process.env.REALPASS_SECRET_KEY = old;
      delete process.env.REALPASS_SECRET_KEY_OLD;
    }
  });

  test("migrating gives the app's user the password from DATABASE_URL, new or changed", async () => {
    const { migrate } = await import("@/server/migrate");
    const { connect } = await import("@/server/db");
    const user = `realpass_pw_${Date.now()}`;
    const url = (password) => Object.assign(new URL(app.database.app), { username: user, password }).href;
    const works = async (password) => {
      const db = connect(url(password), { max: 1 });
      return db.one("SELECT 1 AS ok").then(() => true, () => false).finally(() => db.close());
    };
    try {
      await migrate(app.database.admin, url("first"));
      assert.deepEqual([await works("first"), await works("second")], [true, false]);
      await migrate(app.database.admin, url("second"));
      assert.deepEqual([await works("first"), await works("second")], [false, true]);
    } finally {
      await run(`DROP OWNED BY ${user}`);
      await run(`DROP ROLE ${user}`);
    }
  });
});
