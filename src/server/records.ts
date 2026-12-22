/**
 * One student's records: giving a copy (a family's right to see them), and
 * erasing them. And, for the person who runs the server, handing over or
 * deleting a whole school when it leaves.
 */
import { isObj, str, ValidationError } from "@/lib/commands";
import { Client, escapeIdentifier } from "pg";
import { recordAccess } from "./access-log";
import { confirmIdentity } from "./account";
import { asAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import type { Db, Tx } from "./db";
import { HttpError } from "./errors";
import type { Visitor } from "./http";

interface StudentRow {
  id: string;
  first_name: string;
  last_name: string;
  grade: number;
  teacher_id: string | null;
}

async function findStudent(t: Tx, id: string): Promise<StudentRow & { name: string }> {
  const s = await t.one<StudentRow>("SELECT id, first_name, last_name, grade, teacher_id FROM students WHERE school_id = $1 AND id = $2", [t.schoolId, id]);
  if (!s) throw new HttpError(404, "Student not found.");
  return { ...s, name: `${s.first_name} ${s.last_name}` };
}

const json = async (t: Tx, sql: string, params: unknown[]) => (await t.all<{ data_json: unknown }>(sql, params)).map((r) => r.data_json);

/** Everything RealPass holds about one student, as one file. */
export async function exportStudent(db: Db, session: Session, body: unknown, v: Visitor): Promise<{ name: string; data: unknown }> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const id = str(body, "id", { max: 80 })!;
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can export or erase records.");
  await confirmIdentity(db, session, body.password, v);
  return asAdmin(db, session, async (t) => {
    const school = await requireRealSchool(t);
    const s = await findStudent(t, id);
    const teacher = s.teacher_id && (await t.one<{ display_name: string }>("SELECT display_name FROM teachers WHERE school_id = $1 AND id = $2", [t.schoolId, s.teacher_id]));
    const account = await t.one<{ email: string; created_at: number; status: string }>("SELECT u.email, u.created_at, m.status FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND m.student_id = $2", [t.schoolId, id]);
    const mine = [t.schoolId, id];
    const bathrooms = "(SELECT d.id FROM destinations d WHERE d.school_id = $1 AND d.kind = 'bathroom')";
    const notBathroom = `coalesce(data_json ->> 'destinationId', '') NOT IN ${bathrooms} AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.school_id = $1 AND p.id = data_json ->> 'passId' AND p.destination_id IN ${bathrooms})`;
    const data = {
      about: "Everything RealPass holds about this student. Times are milliseconds since 1970; those in passes and history use the school's local clock.",
      school: school.name,
      exportedAt: new Date().toISOString(),
      student: { id, firstName: s.first_name, lastName: s.last_name, grade: s.grade, homeroomTeacher: teacher ? teacher.display_name : null },
      account: account ? { email: account.email, createdAt: account.created_at, status: account.status } : null,
      // A file with a list of bathroom visits is exactly what must not exist.
      leftOut: "Bathroom passes. RealPass keeps no record of a student's bathroom visits: a day after such a pass ends, the student is removed from it.",
      passes: await json(t, `SELECT data_json FROM passes WHERE school_id = $1 AND student_id = $2 AND destination_id NOT IN ${bathrooms} ORDER BY requested_at`, mine),
      accommodationsAndExceptions: await json(t, "SELECT data_json FROM student_exceptions WHERE school_id = $1 AND student_id = $2 ORDER BY seq", mine),
      alerts: await json(t, `SELECT data_json FROM alerts WHERE school_id = $1 AND data_json ->> 'studentId' = $2 AND ${notBathroom} ORDER BY created_at`, mine),
      activity: await json(t, `SELECT data_json FROM activity_events WHERE school_id = $1 AND data_json ->> 'studentId' = $2 AND ${notBathroom} ORDER BY at`, mine),
      changeHistory: await json(t, `SELECT data_json FROM audit_events WHERE school_id = $1 AND data_json ->> 'studentId' = $2 AND ${notBathroom} ORDER BY at`, mine),
      staffChatMentions: await json(t, "SELECT data_json FROM chat_messages WHERE school_id = $1 AND position(lower($2) in lower(data_json ->> 'text')) > 0 ORDER BY at", [t.schoolId, s.name]),
      signIns: account ? await t.all("SELECT at, type, detail, network FROM access_events WHERE school_id = $1 AND (target = $2 OR target = $3) ORDER BY id", [t.schoolId, s.name, account.email]) : [],
    };
    await recordAccess(t, "records.exported", { actor: session.userName, target: s.name, detail: `${data.passes.length} passes` });
    return { name: s.name, data };
  });
}

/**
 * Erases a student: account, passes, accommodations, alerts, activity, and
 * staff chat messages that name them. The change history and the sign-in
 * record can't be edited by anyone, so entries there that mention the student
 * stay until the school's retention period ends. The screen says so first.
 */
export async function eraseStudent(db: Db, session: Session, body: unknown, v: Visitor): Promise<{ name: string; passes: number; historyLeft: number }> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const id = str(body, "id", { max: 80 })!;
  const typed = str(body, "confirmName", { max: 200 })!;
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can export or erase records.");
  await confirmIdentity(db, session, body.password, v);
  return asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const s = await findStudent(t, id);
    if (typed.trim().toLowerCase() !== s.name.toLowerCase()) throw new HttpError(400, `Type the student's name exactly: ${s.name}`);
    const out = { name: s.name, ...(await removeStudent(t, id, s.name)) };
    await recordAccess(t, "records.erased", { actor: session.userName, target: s.name, detail: `${out.passes} passes and everything linked to them` });
    return out;
  });
}

/** Takes a student out of every table that can be changed. Lock the school first. */
export async function removeStudent(t: Tx, id: string, name: string): Promise<{ passes: number; historyLeft: number }> {
  const mine = [t.schoolId, id];
  // The account goes first (with its sessions, links and read marks), because it points at the student.
  await t.run("DELETE FROM users u USING memberships m WHERE m.user_id = u.id AND m.school_id = $1 AND m.student_id = $2", mine);
  await t.run("DELETE FROM alerts WHERE school_id = $1 AND data_json ->> 'studentId' = $2", mine);
  await t.run("DELETE FROM activity_events WHERE school_id = $1 AND data_json ->> 'studentId' = $2", mine);
  await t.run("DELETE FROM chat_messages WHERE school_id = $1 AND position(lower($2) in lower(data_json ->> 'text')) > 0", [t.schoolId, name]);
  const passes = await t.run("DELETE FROM passes WHERE school_id = $1 AND student_id = $2", mine);
  await t.run("DELETE FROM students WHERE school_id = $1 AND id = $2", mine); // accommodations go with the student
  // Every server forgets the copy it holds.
  await t.run("UPDATE schools SET roster_rev = roster_rev + 1 WHERE id = $1", [t.schoolId]);
  await t.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = $1", [t.schoolId]);
  const left = await t.one<{ n: number }>("SELECT count(*) AS n FROM audit_events WHERE school_id = $1 AND data_json ->> 'studentId' = $2", mine);
  return { passes, historyLeft: left!.n };
}

/* ------------- A whole school leaving (command line, database owner) ------------- */

/** Columns that are secrets rather than the school's records. */
const SECRETS = ["token_hash", "old_token_hash", "code_hash", "password_hash", "totp_secret", "totp_pending", "totp_last_step", "recovery_codes_json", "refresh_token"];

async function schoolTables(c: Client): Promise<string[]> {
  return (await c.query<{ t: string }>("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'school_id' ORDER BY 1")).rows.map((r) => r.t);
}

async function realSchool(c: Client, code: string): Promise<{ id: string; name: string }> {
  const s = (await c.query<{ id: string; name: string; is_demo: boolean }>("SELECT id, name, is_demo FROM schools WHERE code = upper($1)", [code])).rows[0];
  if (!s || s.is_demo) throw new Error("No real school uses that code.");
  return s;
}

/** Everything one school has, without passwords and keys. */
export async function exportSchool(adminUrl: string, code: string): Promise<Record<string, unknown>> {
  const c = new Client({ connectionString: adminUrl, application_name: "realpass-export" });
  await c.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const school = await realSchool(c, code);
    const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), schools: (await c.query("SELECT * FROM schools WHERE id = $1", [school.id])).rows };
    for (const t of await schoolTables(c)) {
      if (["sessions", "account_tokens", "known_browsers"].includes(t)) continue;
      const rows = (await c.query<Record<string, unknown>>(`SELECT * FROM ${escapeIdentifier(t)} WHERE school_id = $1`, [school.id])).rows;
      out[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRETS.includes(k))));
    }
    return out;
  } finally {
    await c.end();
  }
}

/** Deletes a school and everything in it, history included. Cannot be undone. Returns rows per table. */
export async function deleteSchool(adminUrl: string, code: string, confirmName: string): Promise<{ name: string; rows: number }> {
  const c = new Client({ connectionString: adminUrl, application_name: "realpass-delete-school" });
  await c.connect();
  try {
    await c.query("BEGIN");
    const school = await realSchool(c, code);
    if (school.name !== confirmName) throw new Error(`To confirm, repeat the school's exact name: --name "${school.name}"`);
    // The histories refuse deletion, on purpose. A school that leaves is the one exception, and only the owner can make it.
    for (const t of ["audit_events", "access_events"]) await c.query(`ALTER TABLE ${t} DISABLE TRIGGER no_edit`);
    let rows = 0;
    const tables = await schoolTables(c);
    for (const t of tables) rows += Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${escapeIdentifier(t)} WHERE school_id = $1`, [school.id])).rows[0].n);
    // Records that point at people and places first, then the rest goes with the school.
    for (const t of ["audit_events", "access_events", "passes", "student_exceptions", "memberships", "students"]) await c.query(`DELETE FROM ${t} WHERE school_id = $1`, [school.id]);
    await c.query("DELETE FROM schools WHERE id = $1", [school.id]);
    for (const t of ["audit_events", "access_events"]) await c.query(`ALTER TABLE ${t} ENABLE TRIGGER no_edit`);
    await c.query("COMMIT");
    return { name: school.name, rows };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}
