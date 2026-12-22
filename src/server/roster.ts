/**
 * Bringing many people in at once. A file, Google Workspace and Clever all end
 * up here with the same kind of list, so there is one set of rules:
 *
 *   1. planRoster() compares the list with the school and says what would
 *      happen: who is added, who changes, who would leave, and what is wrong.
 *      It changes nothing. Administrators see this first.
 *   2. applyRoster() does exactly that, all of it or none of it.
 *
 * What a list can never do: make someone an administrator, change an
 * administrator's or hall monitor's role, or touch another school.
 */
import { isObj, oneOf, ValidationError } from "@/lib/commands";
import { displayNameOf, EMAIL, roomName } from "@/lib/roster-file";
import type { Role, Student, Teacher } from "@/lib/types";
import type { AccessEventType } from "./access-log";
import { asAdmin, readAsAdmin, requireRealSchool } from "./accounts";
import { newId, type Session } from "./auth";
import { toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { insertRows, rosterChanged } from "./repo";

export type Source = "file" | "google" | "clever";
export type Provider = Exclude<Source, "file">;
export type RosterRole = "student" | "teacher" | "monitor";

export interface RosterPerson {
  role: RosterRole;
  firstName: string;
  lastName: string;
  email: string;
  /** The provider's lasting id for this person. A file has none. */
  subject?: string;
  /** Line in the file, to point at when something is wrong. */
  line?: number;
  grade?: number;
  /** The homeroom teacher: their email, the provider's id for them, or their name. */
  homeroom?: string;
  title?: string;
  teaches?: string;
  room?: string;
  floor?: number;
}

export interface PlanLine {
  name: string;
  email: string;
  role: RosterRole;
  /** In plain words: what happens, or what is wrong. */
  text: string;
  line?: number;
}

export interface RosterPlan {
  add: PlanLine[];
  change: PlanLine[];
  leave: PlanLine[];
  /** These people are skipped. Everything else still goes through. */
  problems: PlanLine[];
  /** Added or kept, but something needs a look. */
  notes: PlanLine[];
  same: number;
}

interface Known {
  user_id: string;
  membership_id: string;
  role: Role;
  status: "active" | "removed";
  name: string;
  email: string | null;
  joined_at: number | null;
  subject: string | null;
  /** False: they still have to show, with their password, that the Clever account is theirs. */
  confirmed: boolean | null;
  /** The provider's list had them before. Only then can they leave with it. */
  on_roster: boolean | null;
  /** The administrator who removed them by hand. */
  removed_by: string | null;
  student_id: string | null;
  teacher_id: string | null;
  first_name: string | null;
  last_name: string | null;
  grade: number | null;
  homeroom: string | null;
  t_name: string | null;
  display_name: string | null;
  t_subject: string | null;
  room: string | null;
  floor: number | null;
}

/** The plan plus the rows to write. Only the first part leaves this file. */
interface Work {
  plan: RosterPlan;
  users: { id: string; email: string; name: string; again: boolean }[];
  memberships: { id: string; user_id: string; role: RosterRole; student_id: string | null; teacher_id: string | null }[];
  students: Student[];
  teachers: Teacher[];
  names: { id: string; name: string; email: string }[];
  links: { user_id: string; subject: string; confirmed: boolean }[];
  leave: Known[];
  /** People who left and whose email address now belongs to somebody new. */
  free: string[];
}

export const ROLE_WORD: Record<RosterRole, string> = { student: "Student", teacher: "Teacher", monitor: "Hall monitor" };
const TITLES = ["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."];

const tidy = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const titleOf = (s: string | undefined) => TITLES.find((t) => plain(t) === plain(s ?? ""));

async function known(t: Tx, provider: Provider | null): Promise<Known[]> {
  return t.all<Known>(
    `SELECT u.id AS user_id, m.id AS membership_id, m.role, m.status, m.removed_by, u.name, u.email, u.joined_at, i.subject, i.confirmed, i.on_roster, m.student_id, m.teacher_id,
            s.first_name, s.last_name, s.grade, s.teacher_id AS homeroom, te.name AS t_name, te.display_name, te.subject AS t_subject, te.room, te.floor
       FROM memberships m JOIN users u ON u.id = m.user_id
       LEFT JOIN identities i ON i.school_id = m.school_id AND i.user_id = u.id AND i.provider = $2
       LEFT JOIN students s ON s.school_id = m.school_id AND s.id = m.student_id
       LEFT JOIN teachers te ON te.school_id = m.school_id AND te.id = m.teacher_id
      WHERE m.school_id = $1 AND NOT u.is_demo`,
    [t.schoolId, provider],
  );
}

/**
 * What would happen. `everyone` says the list is the complete roster at the
 * provider, so people it brought in earlier and no longer has are leaving.
 * A file is never treated that way.
 */
async function work(t: Tx, source: Source, people: RosterPerson[], everyone: boolean): Promise<Work> {
  const provider = source === "file" ? null : source;
  const all = await known(t, provider);
  const floors = (await t.all<{ number: number }>("SELECT number FROM floors WHERE school_id = $1 ORDER BY number", [t.schoolId])).map((f) => f.number);
  const at = source === "google" ? "Google" : "Clever";
  /**
   * May the provider's word alone open this account? Google checks that an
   * address is really theirs. Clever doesn't, so there only for accounts that
   * nobody has used yet, and never for an administrator's.
   */
  const trusted = (k: Known) => source === "google" || (k.joined_at === null && k.role !== "admin");
  const canNow = (k: Known) => (trusted(k) ? `Can now sign in with ${at}` : `Can sign in with ${at} after typing their RealPass password once`);
  const bySubject = new Map(all.filter((k) => k.subject).map((k) => [k.subject!, k]));
  const byEmail = new Map(all.filter((k) => k.email).map((k) => [k.email!, k]));
  const w: Work = { plan: { add: [], change: [], leave: [], problems: [], notes: [], same: 0 }, users: [], memberships: [], students: [], teachers: [], names: [], links: [], leave: [], free: [] };

  const seen = new Map<string, number | undefined>();
  const found = new Set<string>();
  /** Everything a homeroom can be called → the teacher's row. null = more than one teacher has that name. */
  const teacherBy = new Map<string, string | null>();
  const call = (key: string | null | undefined, id: string) => {
    if (key) teacherBy.set(key, teacherBy.has(key) && teacherBy.get(key) !== id ? null : id);
  };
  const callTeacher = (id: string, name: string, display: string, email: string | null, subject: string | null | undefined) => {
    call(email && `@${email}`, id);
    call(subject && `#${subject}`, id);
    call(plain(name), id);
    call(plain(display), id);
  };
  for (const k of all) if (k.status === "active" && k.teacher_id) callTeacher(k.teacher_id, k.t_name!, k.display_name!, k.email, k.subject);

  // Teachers first, so that students can point at them wherever they are in the list.
  const order: RosterRole[] = ["teacher", "monitor", "student"];
  for (const raw of [...people].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))) {
    const first = tidy(raw.firstName, 60);
    const last = tidy(raw.lastName, 60);
    const email = tidy(raw.email, 254).toLowerCase();
    const name = tidy(`${first} ${last}`, 80);
    const say = (list: PlanLine[], text: string) => void list.push({ name: name || email || "(no name)", email, role: raw.role, text, line: raw.line });
    const wrong = (text: string) => say(w.plan.problems, text);

    let k = (raw.subject && bySubject.get(raw.subject)) || byEmail.get(email);
    if (k && k.status === "removed" && k.subject && raw.subject && k.subject !== raw.subject) {
      // Same address, different person: they must not get the old one's account.
      w.free.push(k.user_id);
      byEmail.delete(email);
      k = undefined;
    }
    // Even when something is wrong with their record, they are still on the list: they haven't left.
    if (k) found.add(k.user_id);
    if (k && provider && k.status === "removed" && k.removed_by) { say(w.plan.notes, "Was removed by an administrator, so stays out. Invite them to let them in again."); continue; }
    if (first.length < 1 || last.length < 1) { wrong("The first or last name is missing."); continue; }
    if (!EMAIL.test(email)) { wrong(email ? "The email address doesn't look right." : "The email address is missing."); continue; }
    if (seen.has(email)) { wrong(`This email is on the list twice${seen.get(email) ? ` (also line ${seen.get(email)})` : ""}.`); continue; }
    seen.set(email, raw.line);
    if (raw.role === "student" && !(Number.isInteger(raw.grade) && raw.grade! >= 9 && raw.grade! <= 12)) { wrong(raw.grade === undefined ? "The grade is missing." : "RealPass works with grades 9 to 12."); continue; }
    if (raw.floor !== undefined && !floors.includes(raw.floor)) { wrong(`The school has no floor ${raw.floor}. Its floors are ${floors.join(", ")}.`); continue; }
    const other = byEmail.get(email);
    if (k && other && other !== k) { wrong("This email now belongs to somebody else at the school. Remove that person first."); continue; }
    if (k?.subject && raw.subject && k.subject !== raw.subject) { wrong("This email is linked to a different account at the provider. If it was given to a new person, remove the old one first."); continue; }

    const active = k?.status === "active";
    if (k && active && (k.role === "admin" || k.role === "monitor") && k.role !== raw.role) {
      // Their role stays what an administrator made it. Only the sign-in is linked.
      if (raw.subject && !k.on_roster) w.links.push({ user_id: k.user_id, subject: raw.subject, confirmed: trusted(k) });
      if (raw.subject && !k.subject) {
        say(w.plan.change, `${canNow(k)}. Stays ${k.role === "admin" ? "an administrator" : "a hall monitor"}.`);
      } else w.plan.same++;
      continue;
    }
    if (k && active && k.role !== raw.role) { wrong(`Already at this school as a ${ROLE_WORD[k.role as RosterRole].toLowerCase()}. Remove them first to change that.`); continue; }

    const changes: string[] = [];
    let studentId = k?.role === "student" ? k.student_id : null;
    let teacherId = k?.role === "teacher" ? k.teacher_id : null;

    if (raw.role === "teacher") {
      const title = titleOf(raw.title) ?? (k?.display_name ? titleOf(k.display_name.split(" ")[0]) : undefined);
      const row: Teacher = {
        id: teacherId ?? newId("t"),
        name,
        displayName: displayNameOf(first, last, title),
        subject: tidy(raw.teaches, 60) || (k?.t_subject ?? ""),
        room: roomName(raw.room) || (k?.room ?? ""),
        floor: raw.floor ?? k?.floor ?? floors[0] ?? 1,
      };
      if (teacherId && active) {
        if (row.displayName !== k!.display_name) changes.push(`Shown as ${row.displayName}`);
        if (row.subject !== k!.t_subject) changes.push(`Subject: ${row.subject}`);
        if (row.room !== k!.room) changes.push(row.room);
        if (row.floor !== k!.floor) changes.push(`Floor ${row.floor}`);
      }
      if (!active || changes.length || k!.name !== name) w.teachers.push(row);
      teacherId = row.id;
      callTeacher(row.id, name, row.displayName, email, raw.subject);
      if (!active && !row.room) say(w.plan.notes, "No room yet. You can add it on the People page.");
    } else if (raw.role === "student") {
      const asked = tidy(raw.homeroom, 254);
      const key = asked && [`#${asked}`, `@${asked.toLowerCase()}`, plain(asked)].find((x) => teacherBy.has(x));
      const match = key ? teacherBy.get(key) : undefined;
      if (asked && match === undefined) say(w.plan.notes, `No teacher found for “${asked}”. ${active && k!.homeroom ? "Their homeroom stays as it is." : "They choose their teacher when they ask for a pass."}`);
      if (match === null) say(w.plan.notes, `More than one teacher is called “${asked}”. Use the teacher's email instead.`);
      const row: Student = { id: studentId ?? newId("s"), firstName: first, lastName: last, grade: raw.grade as Student["grade"], teacherId: match ?? k?.homeroom ?? "" };
      if (studentId && active) {
        if (row.grade !== k!.grade) changes.push(`Grade ${row.grade}`);
        if (row.teacherId !== (k!.homeroom ?? "")) changes.push("New homeroom teacher");
      }
      if (!active || changes.length || k!.name !== name) w.students.push(row);
      studentId = row.id;
    }

    if (k && active) {
      // Until they have shown that the Clever account is theirs, it can't move their email:
      // a password reset would then go to somebody else.
      const address = k.confirmed === false ? k.email! : email;
      if (address !== email) say(w.plan.notes, `Has a new email in ${at} (${email}). RealPass keeps the old one until they have signed in with ${at} once.`);
      if (k.name !== name) changes.unshift(`Name was ${k.name}`);
      if (k.email !== address) changes.push(`Email was ${k.email}`);
      if (k.name !== name || k.email !== address) w.names.push({ id: k.user_id, name, email: address });
      if (raw.subject && !k.on_roster) w.links.push({ user_id: k.user_id, subject: raw.subject, confirmed: trusted(k) });
      if (raw.subject && !k.subject) changes.push(canNow(k));
      if (changes.length) say(w.plan.change, changes.join(". "));
      else w.plan.same++;
      continue;
    }
    const userId = k?.user_id ?? newId("usr");
    w.users.push({ id: userId, email, name, again: Boolean(k) });
    w.memberships.push({ id: k?.membership_id ?? newId("m"), user_id: userId, role: raw.role, student_id: studentId, teacher_id: teacherId });
    if (raw.subject) w.links.push({ user_id: userId, subject: raw.subject, confirmed: true }); // new, or starting clean
    say(w.plan.add, k ? `${ROLE_WORD[raw.role]}, back again` : raw.role === "student" ? `Student, grade ${raw.grade}` : ROLE_WORD[raw.role]);
  }

  if (everyone && provider) {
    // Only people who were on its list before. Whoever was added by hand or by file stays.
    for (const k of all) {
      if (k.status !== "active" || !k.on_roster || found.has(k.user_id) || (k.role !== "student" && k.role !== "teacher")) continue;
      w.leave.push(k);
      w.plan.leave.push({ name: k.name, email: k.email ?? "", role: k.role, text: "No longer on the list. Loses access; past passes stay." });
    }
  }
  return w;
}

export const planRoster = async (t: Tx, source: Source, people: RosterPerson[], everyone = false): Promise<RosterPlan> => (await work(t, source, people, everyone)).plan;

/** A list that is suddenly much shorter is usually a mistake at the provider, not a school emptying out. */
export const tooManyLeaving = (plan: RosterPlan, before: number) => plan.leave.length > 5 && plan.leave.length > before * 0.1;

/** Does it. Lock the school first. Returns what was done and who is new. */
export async function applyRoster(t: Tx, source: Source, people: RosterPerson[], by: string, everyone = false): Promise<{ plan: RosterPlan; added: string[] }> {
  const w = await work(t, source, people, everyone);
  const school = { school_id: t.schoolId };
  const now = Date.now();

  // Who leaves first, so an email they had is free again.
  for (const k of w.leave) {
    await t.run("UPDATE memberships SET status = 'removed', removed_by = NULL WHERE id = $1", [k.membership_id]);
    await t.run("DELETE FROM sessions WHERE membership_id = $1", [k.membership_id]);
  }
  if (w.free.length) await t.run("UPDATE users SET email = NULL WHERE school_id = $1 AND id = ANY($2)", [t.schoolId, w.free]);
  for (const n of w.names) await t.run("UPDATE users SET name = $2, email = $3 WHERE id = $1", [n.id, n.name, n.email]);

  // Somebody who comes back starts clean: no old password, no old two-step key.
  const back = w.users.filter((u) => u.again);
  for (const u of back)
    await t.run("UPDATE users SET name = $2, email = $3, password_hash = NULL, joined_at = NULL, totp_secret = NULL, totp_pending = NULL, totp_since = NULL, recovery_codes_json = NULL WHERE id = $1", [u.id, u.name, u.email]);
  await insertRows(
    t,
    "users",
    { id: "text", school_id: "text", email: "text", name: "text", is_demo: "boolean", created_at: "bigint" },
    w.users.filter((u) => !u.again).map((u) => ({ ...school, id: u.id, email: u.email, name: u.name, is_demo: false, created_at: now })),
  );
  await insertRows(
    t,
    "teachers",
    { school_id: "text", id: "text", name: "text", display_name: "text", subject: "text", room: "text", floor: "int" },
    w.teachers.map((x) => ({ ...school, id: x.id, name: x.name, display_name: x.displayName, subject: x.subject, room: x.room, floor: x.floor })),
    "ON CONFLICT (school_id, id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name, subject = excluded.subject, room = excluded.room, floor = excluded.floor",
  );
  await insertRows(
    t,
    "students",
    { school_id: "text", id: "text", first_name: "text", last_name: "text", grade: "int", teacher_id: "text" },
    w.students.map((x) => ({ ...school, id: x.id, first_name: x.firstName, last_name: x.lastName, grade: x.grade, teacher_id: x.teacherId || null })),
    "ON CONFLICT (school_id, id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, grade = excluded.grade, teacher_id = excluded.teacher_id",
  );
  await insertRows(
    t,
    "memberships",
    { id: "text", school_id: "text", user_id: "text", role: "text", student_id: "text", teacher_id: "text", status: "text", created_at: "bigint" },
    w.memberships.map((m) => ({ ...school, ...m, status: "active", created_at: now })),
    "ON CONFLICT (school_id, user_id) DO UPDATE SET role = excluded.role, student_id = excluded.student_id, teacher_id = excluded.teacher_id, status = 'active', removed_by = NULL",
  );
  if (source !== "file")
    await insertRows(
      t,
      "identities",
      { school_id: "text", provider: "text", subject: "text", user_id: "text", created_at: "bigint", on_roster: "boolean", confirmed: "boolean" },
      w.links.map((l) => ({ ...school, provider: source, subject: l.subject, user_id: l.user_id, created_at: now, on_roster: true, confirmed: l.confirmed })),
      // Somebody who confirmed it once doesn't have to again.
      "ON CONFLICT (school_id, provider, user_id) DO UPDATE SET subject = excluded.subject, on_roster = true, confirmed = identities.confirmed OR excluded.confirmed",
    );

  const from = { file: "from a file", google: "from Google Workspace", clever: "from Clever" }[source];
  const event = (type: AccessEventType) => (l: PlanLine) => ({ ...school, at: now, type, actor: by, target: l.name, detail: `${type === "member.changed" ? l.text : ROLE_WORD[l.role]}, ${l.email} (${from})`.slice(0, 500) });
  await insertRows(
    t,
    "access_events",
    { school_id: "text", at: "bigint", type: "text", actor: "text", target: "text", detail: "text" },
    [...w.plan.add.map(event("member.added")), ...w.plan.change.map(event("member.changed")), ...w.plan.leave.map(event("member.removed"))],
  );
  if (w.users.length || w.teachers.length || w.students.length || w.leave.length || w.names.length) await rosterChanged(t);
  return { plan: w.plan, added: w.users.map((u) => u.id) };
}

/** Checks a list that came from a browser. Values are only trimmed here; planRoster says what is wrong with each person. */
export function parsePeople(value: unknown, max: number): RosterPerson[] {
  if (!Array.isArray(value) || !value.length) throw new ValidationError("There are no people in this list.");
  if (value.length > max) throw new ValidationError(`One file can have at most ${max.toLocaleString("en-US")} people. Split it into parts.`);
  const text = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.slice(0, n) : undefined);
  const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : undefined);
  return value.map((v, i) => {
    const o = (typeof v === "object" && v ? v : {}) as Record<string, unknown>;
    if (o.role !== "student" && o.role !== "teacher" && o.role !== "monitor") throw new ValidationError(`Person ${i + 1}: the role must be student, teacher or hall monitor. Invite administrators one at a time.`);
    return { role: o.role, firstName: text(o.firstName, 200) ?? "", lastName: text(o.lastName, 200) ?? "", email: text(o.email, 300) ?? "", line: whole(o.line), grade: whole(o.grade), homeroom: text(o.homeroom, 254), title: text(o.title, 10), teaches: text(o.teaches, 200), room: text(o.room, 100), floor: whole(o.floor) };
  });
}

/* ------------------------- Adding people from a file ------------------------- */

export const FILE_MAX = 3000;
/** 3,000 people with long names and rooms fit well inside this. */
export const FILE_BYTES = 2 * 1024 * 1024;

/**
 * An administrator looks at (preview) or applies a list they opened on their
 * computer. The browser reads the file; only the people in it come here. The
 * school is always the administrator's own.
 */
export async function rosterFromFile(db: Db, session: Session, body: unknown): Promise<{ plan: RosterPlan; applied: boolean }> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const action = oneOf(body, "action", ["preview", "apply"] as const)!;
  const people = parsePeople(body.people, FILE_MAX);
  if (action === "preview")
    return readAsAdmin(db, session, async (t) => {
      await requireRealSchool(t);
      return { plan: await planRoster(t, "file", people), applied: false };
    });
  const expect = isObj(body.expect) ? body.expect : {};
  return asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const started = Date.now();
    const { plan } = await applyRoster(t, "file", people, session.userName);
    // What is done must be what was shown. Throwing undoes all of it.
    if (plan.add.length !== expect.add || plan.change.length !== expect.change) throw new HttpError(409, "People at this school changed while you were looking. Check the new list and try again.");
    await t.run("INSERT INTO sync_runs (school_id, source, started_at, finished_at, ok, by, result_json) VALUES ($1, 'file', $2, $3, true, $4, $5)", [t.schoolId, started, Date.now(), session.userName, toJson(counts(plan))]);
    return { plan, applied: true };
  });
}

export const counts = (p: RosterPlan) => ({ added: p.add.length, changed: p.change.length, left: p.leave.length, same: p.same, problems: p.problems.slice(0, 50), problemCount: p.problems.length });
