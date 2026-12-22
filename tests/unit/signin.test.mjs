// Guessing passwords, and a whole school joining at once. These are slow on
// purpose: every checked password takes about 0.2 seconds to verify.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { PASSWORD, call, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
const { routes: r, sql } = app;
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");
after(app.cleanup);

const { one, run } = sql;
const login = (s, who, password, headers = {}, cookie) => call(r.login, { body: { code: s.code, email: who.includes("@") ? who : s.email(who), password }, headers, cookie });
let n = 0;
const newAddress = () => `198.51.${(n >> 8) & 255}.${n++ & 255}`;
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

  test("an invitation says and changes nothing about an account the same email has at another school", async () => {
    const token = await B.invite({ email: A.email("student"), role: "student", name: "Same Person", grade: 9, teacherId: B.teacherId });
    const other = "another-password-5";
    assert.equal((await call(r.accept, { body: { token, name: "Same Person", password: other }, headers: { "x-forwarded-for": newAddress() } })).status, 200, "no question about the other account");
    const at = async (s, password) => (await login(s, A.email("student"), password, { "x-forwarded-for": newAddress() })).status;
    assert.deepEqual([await at(A, PASSWORD), await at(A, other), await at(B, other), await at(B, PASSWORD)], [200, 401, 200, 401], "each school has its own password");
    assert.equal((await one("SELECT count(*) AS n FROM users WHERE email = ?", A.email("student"))).n, 2);
  });

  test("locking an account at one school does not lock the same email at another", async () => {
    for (let i = 0; i < 10; i++) await login(B, A.email("student"), `wrong-${i}`, { "x-forwarded-for": newAddress() });
    assert.equal((await login(B, A.email("student"), "another-password-5", { "x-forwarded-for": newAddress() })).status, 429);
    assert.equal((await login(A, "student", PASSWORD, { "x-forwarded-for": newAddress() })).status, 200);
  });

  test("one address trying many accounts is stopped, but never people on browsers they have used before", async () => {
    const { LIMITS } = await import("@/server/limits");
    assert.ok(LIMITS.address.max >= 200, "a school network must be able to make ordinary mistakes");
    const from = { "x-forwarded-for": "203.0.113.50" };
    await run("DELETE FROM rate_limits"); // earlier tests used up some of these accounts' attempts
    const first = await login(B, "teacher", PASSWORD, from);
    assert.equal(first.status, 200);
    const teacher = first.cookie;
    const s = [];
    for (let i = 0; i < 20; i++) {
      s.push((await login(B, `person${i}@bbb-1.test`, "Password123", from)).status);
      if (i === 9) await run("UPDATE rate_limits SET count = ? WHERE key LIKE 'address:%' AND count = 10", LIMITS.address.max - 5); // skip ahead
    }
    assert.equal(checked(s), 15);
    assert.equal((await login(B, "admin", PASSWORD, from)).status, 429, "a browser never used before is limited");
    assert.equal((await login(B, "teacher", PASSWORD, from, teacher)).status, 200);
    await run("DELETE FROM rate_limits WHERE key LIKE 'address:%'");
  });

  test("a limit ends after its 15 minutes", async () => {
    await run("DELETE FROM rate_limits");
    for (let i = 0; i < 8; i++) await login(B, "teacher", `wrong-${i}`, { "x-forwarded-for": newAddress() });
    const blocked = await login(B, "teacher", PASSWORD, { "x-forwarded-for": newAddress() });
    assert.equal(blocked.status, 429, "the account is at its limit");
    const until = Number(blocked.headers.get("retry-after"));
    assert.ok(until > 0 && until <= 15 * 60, `Retry-After ${until}`);
    await run("UPDATE rate_limits SET window_start = window_start - 15 * 60000");
    assert.equal((await login(B, "teacher", PASSWORD, { "x-forwarded-for": newAddress() })).status, 200);
  });
});

describe("a school joining together", () => {
  test("60 invited students can join from one school network", async () => {
    const s = await Promise.all(Array.from({ length: 60 }, async (_, i) => {
      const token = await B.invite({ email: `kid${i}@bbb-1.test`, role: "student", name: `New Kid${i}`, grade: 9, teacherId: B.teacherId });
      return (await call(r.accept, { body: { token, name: `New Kid${i}`, password: PASSWORD }, headers: { "x-forwarded-for": "203.0.113.9" } })).status;
    }));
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
