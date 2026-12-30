// Adding many people at once: reading the file, the preview, doing it, the
// sign-in links, and the rules a list can never get around.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { PASSWORD, call, mailCatcher, newSchool, openApp } from "./helpers.mjs";

const app = await openApp();
after(app.cleanup);
const { routes: r, sql, getDb } = app;
const { readPeople, parseTable, readGrade, splitName, FileProblem } = await import("@/lib/roster-file");
const { toCsv } = await import("@/lib/csv");
const { applyRoster, planRoster, tooManyLeaving } = await import("@/server/roster");
const { inSchool, lockSchool } = await import("@/server/db");
const A = await newSchool(app, "AAA-1");
const B = await newSchool(app, "BBB-1");

describe("reading a file", () => {
  test("understands common column names, quotes, separators and grades", () => {
    const comma = readPeople('\uFEFFStudent Last Name,Student First Name,GradeLevel,Student Email,HR Teacher\r\n"O\'Neil, Jr.",José,09,JO@x.test,"Carter, Rosa"\r\n\r\n', "student");
    assert.deepEqual(comma.people, [{ role: "student", firstName: "José", lastName: "O'Neil, Jr.", email: "JO@x.test", line: 2, grade: 9, homeroom: "Carter, Rosa" }]);
    const semi = readPeople('Name;Email;Grade\n"Lee, Ana";a@x.test;Sophomore\nSam van Dyk;s@x.test;12th', "student");
    assert.deepEqual(semi.people.map((p) => [p.firstName, p.lastName, p.grade]), [["Ana", "Lee", 10], ["Sam", "van Dyk", 12]]);
    const tab = readPeople("Title\tFirst\tLast\tStaff Email\tDepartment\tRoom\nMs.\tRosa\tCarter\tr@x.test\tMath\t214", "teacher");
    assert.deepEqual(tab.people[0], { role: "teacher", firstName: "Rosa", lastName: "Carter", email: "r@x.test", line: 2, title: "Ms.", teaches: "Math", room: "214", floor: 2 });
    assert.deepEqual(parseTable('a,b\n"x\ny","say ""hi"""'), [["a", "b"], ["x\ny", 'say "hi"']]);
    assert.deepEqual(["9", "Grade 10", "11.0", "senior", "K", "", "2027"].map(readGrade), [9, 10, 11, 12, undefined, undefined, undefined]);
    assert.deepEqual(splitName("Cher"), ["Cher", ""]);
  });

  test("a role column is followed, but never makes an administrator", () => {
    const f = readPeople("Name,Email,Role,Grade\nA B,a@x.test,Student,9\nC D,c@x.test,Teacher,\nE F,e@x.test,Assistant Principal,\nG H,g@x.test,Hall Monitor,\nI J,i@x.test,Parent,", "student");
    assert.deepEqual(f.people.map((p) => p.role), ["student", "teacher", "monitor"]);
    assert.deepEqual(f.skipped.map((s) => s.line), [4, 6]);
  });

  test("says in plain words what is wrong with the file", () => {
    for (const [text, word] of [["PK\x03\x04junk", "Excel"], ["First,Last\nA,B", "Email"], ["Email,Grade\na@x.test,9", "name"], ["Name,Email\nA B,a@x.test", "Grade"], ["Name,Email,Grade\n", "no people"]])
      assert.throws(() => readPeople(text, "student"), (e) => e instanceof FileProblem && e.message.includes(word), word);
  });

  test("exports don't become formulas in a spreadsheet", () => {
    assert.equal(toCsv(["a", "b", "c", "d"], [["=HYPERLINK(1)", "+1 555", "@x", -5]]), "a,b,c,d\n'=HYPERLINK(1),'+1 555,'@x,-5");
    assert.equal(toCsv(["a"], [["-12.5"], [" -cmd"], ["plain"]]), "a\n-12.5\n' -cmd\nplain");
  });
});

const send = (cookie, people, action = "preview", expect) => call(r.roster, { cookie, body: { action, people, expect } });
const teacher = (n, more = {}) => ({ role: "teacher", firstName: "Tea", lastName: n, email: `${n.toLowerCase()}@aaa-1.test`, title: "Mr.", teaches: "Art", room: "12", floor: 1, ...more });
const student = (n, more = {}) => ({ role: "student", firstName: "Stu", lastName: n, email: `${n.toLowerCase()}@aaa-1.test`, grade: 9, ...more });
const members = async (cookie = A.admin) => (await call(r.members, { method: "GET", cookie })).data.members;
const dir = async (cookie = A.admin) => (await call(r.state, { method: "GET", cookie })).data.snapshot.directory;
const everything = async () => JSON.stringify([await sql.all("SELECT * FROM users ORDER BY id"), await sql.all("SELECT * FROM memberships ORDER BY id"), await sql.all("SELECT * FROM students ORDER BY id"), await sql.all("SELECT * FROM teachers ORDER BY id")]);

describe("adding people from a file", () => {
  test("the preview changes nothing; doing it does what the preview said", async () => {
    // The student is listed before the teacher they belong to.
    const list = [student("Quill", { homeroom: "banks@aaa-1.test" }), student("Rowe", { homeroom: "Mr. Banks" }), student("Sato", { homeroom: "Nobody Known" }), teacher("Banks"), { role: "monitor", firstName: "Mo", lastName: "Watch", email: "mo@aaa-1.test" }];
    const before = await everything();
    const p = await send(A.admin, list);
    assert.equal(p.status, 200, JSON.stringify(p.data));
    assert.deepEqual([p.data.plan.add.length, p.data.plan.change.length, p.data.plan.problems.length, p.data.plan.notes.length], [5, 0, 0, 1]);
    assert.equal(await everything(), before);

    const done = await send(A.admin, list, "apply", { add: 5, change: 0 });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    const d = await dir();
    const banks = d.teachers.find((t) => t.displayName === "Mr. Banks");
    assert.deepEqual([banks.room, banks.subject], ["Room 12", "Art"]);
    assert.deepEqual(["Quill", "Rowe", "Sato"].map((n) => d.students.find((s) => s.lastName === n).teacherId), [banks.id, banks.id, ""]);
    assert.equal((await members()).filter((m) => m.joinedAt === null).length, 5);
    const again = await send(A.admin, list);
    assert.deepEqual([again.data.plan.add.length, again.data.plan.change.length, again.data.plan.same], [0, 0, 5]);
    const log = await call(r.access, { method: "GET", cookie: A.admin });
    assert.equal(log.data.events.filter((e) => e.type === "member.added" && e.actor === "Admin AAA-1").length, 5);
    assert.equal((await sql.one("SELECT result_json FROM sync_runs WHERE school_id = ?", A.schoolId)).result_json.added, 5);
  });

  test("changes only what is different, and says what", async () => {
    const p = await send(A.admin, [student("Quill", { grade: 10, homeroom: "banks@aaa-1.test" }), teacher("Banks", { room: "Library" })], "apply", { add: 0, change: 2 });
    assert.deepEqual(p.data.plan.change.map((c) => c.text).sort(), ["Grade 10", "Library"]);
    // Columns that are missing from a later file don't wipe what is known.
    const q = await send(A.admin, [{ role: "teacher", firstName: "Tea", lastName: "Banks", email: "banks@aaa-1.test" }, student("Quill", { grade: 10 })]);
    assert.equal(q.data.plan.same, 2, JSON.stringify(q.data.plan));
  });

  test("someone with a mistake is left out; everyone else still goes in", async () => {
    const p = await send(A.admin, [student("Tran", { grade: 7 }), student("Ueda", { email: "not an email" }), student("Vega", { firstName: "" }), student("Wolf"), student("Wolf"), { ...student("Xu"), grade: undefined }, teacher("Yates", { floor: 9 }), student("Banks")]);
    assert.deepEqual(p.data.plan.add.map((x) => x.name), ["Stu Wolf"]);
    assert.equal(p.data.plan.problems.length, 7);
    assert.match(p.data.plan.problems.find((x) => x.name === "Stu Banks").text, /Already at this school as a teacher/);
  });

  test("two teachers with the same name are never guessed between", async () => {
    const p = await send(A.admin, [teacher("Kim", { email: "k1@aaa-1.test" }), teacher("Kim", { email: "k2@aaa-1.test" }), student("Zeller", { homeroom: "Tea Kim" }), student("Zane", { homeroom: "k2@aaa-1.test" })]);
    assert.equal(p.data.plan.add.length, 4);
    assert.match(p.data.plan.notes.find((n) => n.name === "Stu Zeller").text, /More than one teacher/);
  });

  test("if the school changed since the preview, nothing is done", async () => {
    const before = await everything();
    assert.equal((await send(A.admin, [student("Late")], "apply", { add: 2, change: 0 })).status, 409);
    assert.equal((await send(A.admin, [student("Late")], "apply")).status, 409);
    assert.equal(await everything(), before);
  });

  test("only administrators, only their own school, never an administrator account", async () => {
    const before = await everything();
    for (const c of [A.teacher, A.student]) assert.equal((await send(c, [student("Sneak")], "apply", { add: 1, change: 0 })).status, 403);
    assert.equal((await send(undefined, [student("Sneak")])).status, 401);
    assert.equal((await send(A.admin, [{ ...student("Boss"), role: "admin" }], "apply", { add: 1, change: 0 })).status, 400);
    // Turning the administrator into a student, or renaming them, does nothing.
    const p = await send(A.admin, [{ ...student("Admin"), email: "admin@aaa-1.test" }], "apply", { add: 0, change: 0 });
    assert.deepEqual([p.status, p.data.plan.same], [200, 1]);
    assert.equal(await everything(), before);
    // A school named in the request is ignored: B's administrator adds to B.
    const own = await call(r.roster, { cookie: B.admin, body: { action: "apply", schoolId: A.schoolId, school_id: A.schoolId, people: [student("Bee", { email: "bee@bbb-1.test" })], expect: { add: 1, change: 0 } } });
    assert.equal(own.status, 200);
    assert.equal((await sql.one("SELECT school_id FROM users WHERE email = 'bee@bbb-1.test'")).school_id, B.schoolId);
    // The same email at another school is another account.
    assert.equal((await send(B.admin, [teacher("Banks")])).data.plan.add.length, 1);
    assert.equal((await call(r.roster, { cookie: A.admin, body: { action: "preview", people: [] } })).status, 400);
    assert.equal((await call(r.roster, { cookie: A.admin, body: { action: "preview", people: Array(3001).fill(student("Many")) } })).status, 400);
    assert.equal((await call(r.roster, { cookie: A.admin, body: `{"x":"${"y".repeat(2.2 * 1024 * 1024)}"}` })).status, 413);
    const demo = (await call(r.enter, { body: { code: "RPS-DEMO-1042", role: "admin" } })).cookie;
    assert.ok(demo);
    assert.equal((await send(demo, [student("Demo")])).status, 403);
  });
});

describe("sign-in links for people who were added", () => {
  const idOf = async (name) => (await members()).find((m) => m.name === name).id;
  const links = (cookie, ids) => call(r.links, { cookie, body: { ids } });
  const accept = (url, body = {}) => call(r.accept, { body: { token: url.split("token=")[1], password: PASSWORD, ...body } });

  test("nobody gets in before they set a password", async () => {
    assert.equal((await call(r.login, { body: { code: "AAA-1", email: "quill@aaa-1.test", password: "" } })).status, 401);
    assert.equal((await call(r.login, { body: { code: "AAA-1", email: "quill@aaa-1.test", password: PASSWORD } })).status, 401);
  });

  test("the link sets a password and nothing else, once", async () => {
    const id = await idOf("Stu Quill");
    const one = (await links(A.admin, [id])).data.links[0];
    const two = (await links(A.admin, [id])).data.links[0];
    assert.equal((await accept(one.url)).status, 404, "an older link stops working");
    const see = await call(r.preview, { body: { token: two.url.split("token=")[1] } });
    assert.deepEqual([see.data.name, see.data.onRoster], ["Stu Quill", true]);
    const in_ = await accept(two.url, { name: "Someone Else", role: "admin" });
    assert.equal(in_.status, 200, JSON.stringify(in_.data));
    const me = (await call(r.session, { method: "GET", cookie: in_.cookie })).data;
    assert.ok(JSON.stringify(me).includes("Stu Quill") && !JSON.stringify(me).includes("Someone Else"));
    assert.equal((await accept(two.url)).status, 410);
    assert.equal((await members()).find((m) => m.id === id).joinedAt > 0, true);
    // Joined: no more links, only the normal reset.
    assert.deepEqual((await links(A.admin, [id])).data.links, []);
    assert.equal((await call(r.login, { body: { code: "AAA-1", email: "quill@aaa-1.test", password: PASSWORD } })).status, 200);
  });

  test("a removed person's link stops working", async () => {
    const id = await idOf("Stu Sato");
    const l = (await links(A.admin, [id])).data.links[0];
    assert.equal((await call(r.removeMember, { cookie: A.admin, body: { id } })).status, 200);
    assert.equal((await accept(l.url)).status, 404);
    assert.equal((await dir()).students.find((s) => s.lastName === "Sato").left, true);
  });

  test("only for the administrator's own school", async () => {
    const id = await idOf("Stu Rowe");
    assert.deepEqual((await links(B.admin, [id])).data.links, []);
    assert.equal((await links(A.teacher, [id])).status, 403);
    assert.equal((await links(A.admin, Array(51).fill(id))).status, 400);
  });

  test("are emailed when the server can send email", async () => {
    const mail = await mailCatcher();
    Object.assign(process.env, { SMTP_URL: mail.url, MAIL_FROM: "HallTempo <no-reply@realpass.test>" });
    try {
      const x = await links(A.admin, [await idOf("Stu Rowe"), await idOf("Mo Watch")]);
      assert.deepEqual([x.data.emailed, x.data.links.length], [2, 0]);
      const letter = await mail.to("rowe@aaa-1.test");
      const token = /invite#token=([\w-]+)/.exec(letter ?? "");
      assert.ok(token, "the email holds the link");
    } finally {
      delete process.env.SMTP_URL;
      delete process.env.MAIL_FROM;
      await mail.close?.();
    }
  });
});

describe("a student without a homeroom", () => {
  test("says whose class they are in, and that teacher gets the request", async () => {
    const list = [student("Floats")];
    assert.equal((await send(A.admin, list, "apply", { add: 1, change: 0 })).status, 200);
    const l = (await call(r.links, { cookie: A.admin, body: { ids: [(await members()).find((m) => m.name === "Stu Floats").id] } })).data.links[0];
    const me = (await call(r.accept, { body: { token: l.url.split("token=")[1], password: PASSWORD } })).cookie;
    const ask = (more) => call(r.command, { cookie: me, body: { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true, ...more } });
    assert.equal((await ask({})).status, 400);
    assert.equal((await ask({ teacherId: "t_unknown" })).status, 400);
    assert.equal((await ask({ teacherId: B.teacherId })).status, 400, "another school's teacher");
    assert.equal((await ask({ teacherId: A.teacherId })).status, 200);
    const seen = (await call(r.state, { method: "GET", cookie: A.teacher })).data.snapshot.state.passes.find((p) => p.teacherId === A.teacherId && p.status === "active");
    assert.equal(seen.reason, "Not feeling well");
  });

  test("details can be corrected one by one, by administrators only", async () => {
    const m = (await members()).find((x) => x.name === "Stu Floats");
    const edit = (cookie, body) => call(r.editMember, { cookie, body: { id: m.id, firstName: "Stu", lastName: "Floats", grade: 12, teacherId: A.teacherId, ...body } });
    assert.equal((await edit(A.teacher)).status, 403);
    assert.equal((await edit(B.admin)).status, 404);
    assert.equal((await edit(A.admin, { teacherId: B.teacherId })).status, 400);
    assert.equal((await edit(A.admin, { grade: 13 })).status, 400);
    assert.equal((await edit(A.admin)).status, 200);
    const s = (await dir()).students.find((x) => x.lastName === "Floats");
    assert.deepEqual([s.grade, s.teacherId], [12, A.teacherId]);
    assert.equal((await edit(A.admin, { teacherId: "" })).status, 200);
    assert.equal((await dir()).students.find((x) => x.lastName === "Floats").teacherId, "");
  });
});

// Google and Clever send complete lists with a lasting id for each person.
for (const [provider, CODE] of [["google", "CCC-1"], ["clever", "DDD-1"]])
describe(`a complete list from ${provider}`, () => {
  const C = { t: null };
  const run = (people, everyone = true) => inSchool(getDb(), C.id, async (t) => (await lockSchool(t), applyRoster(t, provider, people, "Automatic", everyone)));
  const plan = (people) => inSchool(getDb(), C.id, (t) => planRoster(t, provider, people, true));
  const P = (n, more = {}) => ({ role: "student", firstName: "Cle", lastName: `Ver${n}`, email: `c${n}@ccc-1.test`, subject: `id-${n}`, grade: 9, ...more });
  test("links people, follows a new email, and removes only those it brought in", async () => {
    const school = await newSchool(app, CODE);
    C.id = school.schoolId;
    const first = await run([P(1), P(2), { ...P(3), email: `student@${CODE.toLowerCase()}.test`, firstName: "Student", lastName: CODE, grade: 10 }]);
    assert.deepEqual([first.plan.add.length, first.plan.change.length], [2, 1]);
    assert.match(first.plan.change[0].text, provider === "google" ? /Can now sign in with Google/ : /Can sign in with Clever after typing their HallTempo password once/);
    // Same person, new email address.
    const moved = await run([P(1, { email: "new1@ccc-1.test" }), P(2), { ...P(3), email: `student@${CODE.toLowerCase()}.test`, firstName: "Student", lastName: CODE, grade: 10 }]);
    assert.match(moved.plan.change[0].text, /Email was c1@ccc-1.test/);
    // 2 has gone. The teacher and administrator were never from Clever, so they stay.
    const less = await run([P(1, { email: "new1@ccc-1.test" }), { ...P(3), email: `student@${CODE.toLowerCase()}.test`, firstName: "Student", lastName: CODE, grade: 10 }]);
    assert.deepEqual(less.plan.leave.map((l) => l.name), ["Cle Ver2"]);
    assert.equal((await sql.one("SELECT count(*) AS n FROM memberships WHERE school_id = ? AND status = 'active'", C.id)).n, 4);
  });

  test("an email address given to somebody new does not hand over the old account", async () => {
    const old = (await sql.one("SELECT id FROM users WHERE school_id = ? AND email = 'c2@ccc-1.test'", C.id)).id;
    const r1 = await run([P(1, { email: "new1@ccc-1.test" }), P(9, { email: "c2@ccc-1.test", firstName: "New" }), { ...P(3), email: `student@${CODE.toLowerCase()}.test`, firstName: "Student", lastName: CODE, grade: 10 }]);
    assert.equal(r1.plan.add.length, 1, JSON.stringify(r1.plan));
    const now = await sql.one("SELECT id, name FROM users WHERE school_id = ? AND email = 'c2@ccc-1.test'", C.id);
    assert.notEqual(now.id, old);
    assert.equal(now.name, "New Ver9");
    // …and while the old person is still here, it is a problem to look at, not a takeover.
    const p = await plan([P(7, { email: "new1@ccc-1.test" })]);
    assert.equal(p.add.length, 0);
    assert.match(p.problems[0].text, /linked to a different account/);
  });

  test("a mistake in someone's record doesn't make them leave", async () => {
    const p = await plan([P(1, { email: "" }), P(9, { email: "c2@ccc-1.test", firstName: "New", grade: 3 })]);
    assert.equal(p.problems.length, 2);
    assert.deepEqual(p.leave.map((l) => l.name), [`Student ${CODE}`]);
  });

  test("someone who comes back starts without their old password", async () => {
    const back = await run([P(1, { email: "new1@ccc-1.test" })]);
    assert.ok(back.plan.leave.some((l) => l.name === `Student ${CODE}`));
    const r2 = await run([P(1, { email: "new1@ccc-1.test" }), { ...P(3), email: `student@${CODE.toLowerCase()}.test`, firstName: "Student", lastName: CODE, grade: 10 }]);
    assert.match(r2.plan.add[0].text, /back again/);
    assert.equal((await call(r.login, { body: { code: CODE, email: `student@${CODE.toLowerCase()}.test`, password: PASSWORD } })).status, 401);
  });

  if (provider === "clever")
    test("an unproven link can't move somebody's email, and never opens an administrator's account", async () => {
      const E = await newSchool(app, "EEE-1");
      const go = (people) => inSchool(getDb(), E.schoolId, async (t) => (await lockSchool(t), applyRoster(t, "clever", people, "Automatic", true)));
      const T = (email) => ({ role: "teacher", firstName: "Teacher", lastName: "EEE-1", email, subject: "t-1" });
      const boss = { role: "teacher", firstName: "Not", lastName: "Boss", email: "admin@eee-1.test", subject: "t-2" };
      const one = await go([T("teacher@eee-1.test"), boss]);
      assert.match(one.plan.change.map((l) => l.text).join(), /password once.*Stays an administrator/s);
      const two = await go([T("thief@evil.test"), boss]);
      assert.match(two.plan.notes[0].text, /keeps the old one/);
      const rows = await sql.all("SELECT u.email, i.confirmed FROM identities i JOIN users u ON u.id = i.user_id WHERE i.school_id = ? ORDER BY u.email", E.schoolId);
      assert.deepEqual(rows, [{ email: "admin@eee-1.test", confirmed: false }, { email: "teacher@eee-1.test", confirmed: false }]);
    });

  test("a list that suddenly lost many people is recognised", () => {
    const leave = (n) => ({ leave: Array(n).fill({}) });
    assert.deepEqual([[5, 5], [6, 100], [10, 100], [11, 100], [6, 20]].map(([n, of]) => tooManyLeaving(leave(n), of)), [false, false, false, true, true]);
  });
});
