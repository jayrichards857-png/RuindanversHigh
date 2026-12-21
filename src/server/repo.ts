/**
 * School records in the database. Every read and write here takes a school id
 * and filters on it; nothing reads across schools. A school's working set
 * (recent passes, open alerts, latest audit entries, settings, simulation) is
 * assembled into the same DemoState shape the app already uses, changed by the
 * shared reducer, and written back as row-level upserts.
 *
 * History is append-only: audit entries, activity and chat that fall out of
 * the working set stay in the database until the school's retention settings
 * remove them (see purgeExpired).
 */
import { demoDirectory, isDemoCode } from "@/lib/demo-schools";
import type { SchoolDirectory } from "@/lib/school";
import type { SimState, World } from "@/lib/engine";
import type { Announcement, AuditEntry, ChatMessage, Coverage, DemoState, Destination, OpsAlert, Pass, Role, Settings, Student, StudentException, Teacher, ActivityEvent } from "@/lib/types";
import { afterCommit, tx, type Db } from "./db";

const DAY = 24 * 60 * 60_000;

export interface SchoolRow {
  id: string;
  code: string;
  name: string;
  is_demo: number;
  sim_mode: "simulated" | "hardware";
  directory_json: string;
  created_at: number;
}

type StoredDirectory = Omit<SchoolDirectory, "teachers" | "students" | "destinations">;

interface Meta {
  version: number;
  schoolId: string;
  sessionId: string;
  sessionStart: number;
  clockOffset: number;
  dayStart: number;
  seq: number;
}

/** Per-person view state: what they have read and opened. */
export interface UserState {
  visited: string[];
  notifRead: string[];
  chatReadAt?: number;
}

/* ------------------------------------------------------------------ */
/* Schools and directory                                               */
/* ------------------------------------------------------------------ */

export function findSchoolByCode(db: Db, code: string): SchoolRow | undefined {
  return db.prepare("SELECT * FROM schools WHERE code = ?").get(code.trim().toUpperCase()) as SchoolRow | undefined;
}

export function getSchool(db: Db, schoolId: string): SchoolRow | undefined {
  return db.prepare("SELECT * FROM schools WHERE id = ?").get(schoolId) as SchoolRow | undefined;
}

export function listDemoSchools(db: Db): SchoolRow[] {
  return db.prepare("SELECT * FROM schools WHERE is_demo = 1 ORDER BY code").all() as unknown as SchoolRow[];
}

export function insertSchool(db: Db, dir: SchoolDirectory, simMode: "simulated" | "hardware", now: number) {
  const { teachers, students, destinations, ...rest } = dir;
  db.prepare("INSERT INTO schools (id, code, name, is_demo, sim_mode, directory_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    dir.school.id,
    dir.school.code,
    dir.school.name,
    dir.school.demo ? 1 : 0,
    simMode,
    JSON.stringify(rest),
    now,
  );
  for (const t of teachers) upsertTeacher(db, dir.school.id, t);
  for (const s of students) upsertStudent(db, dir.school.id, s);
  const ins = db.prepare("INSERT INTO destinations (school_id, id, name, short_name, kind, floor, location, gender, facility_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const d of destinations) ins.run(dir.school.id, d.id, d.name, d.shortName, d.kind, d.floor, d.location, d.gender ?? null, d.facilityId ?? null);
}

export function upsertTeacher(db: Db, schoolId: string, t: Teacher) {
  db.prepare(
    "INSERT INTO teachers (school_id, id, name, display_name, subject, room, floor) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name, subject = excluded.subject, room = excluded.room, floor = excluded.floor",
  ).run(schoolId, t.id, t.name, t.displayName, t.subject, t.room, t.floor);
}

export function upsertStudent(db: Db, schoolId: string, s: Student) {
  db.prepare(
    "INSERT INTO students (school_id, id, first_name, last_name, grade, teacher_id, restroom) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, grade = excluded.grade, teacher_id = excluded.teacher_id, restroom = excluded.restroom",
  ).run(schoolId, s.id, s.firstName, s.lastName, s.grade, s.teacherId, s.restroom ?? null);
}

export function loadDirectory(db: Db, schoolId: string): SchoolDirectory {
  const school = getSchool(db, schoolId);
  if (!school) throw new Error(`Unknown school ${schoolId}`);
  const rest = JSON.parse(school.directory_json) as StoredDirectory;
  const teachers = (db.prepare("SELECT * FROM teachers WHERE school_id = ? ORDER BY rowid").all(schoolId) as Record<string, unknown>[]).map(
    (r): Teacher => ({ id: r.id as string, name: r.name as string, displayName: r.display_name as string, subject: r.subject as string, room: r.room as string, floor: r.floor as Teacher["floor"] }),
  );
  const students = (db.prepare("SELECT * FROM students WHERE school_id = ? ORDER BY rowid").all(schoolId) as Record<string, unknown>[]).map(
    (r): Student => ({ id: r.id as string, firstName: r.first_name as string, lastName: r.last_name as string, grade: r.grade as Student["grade"], teacherId: r.teacher_id as string, ...(r.restroom ? { restroom: r.restroom as Student["restroom"] } : {}) }),
  );
  const destinations = (db.prepare("SELECT * FROM destinations WHERE school_id = ? ORDER BY rowid").all(schoolId) as Record<string, unknown>[]).map(
    (r): Destination => ({
      id: r.id as string,
      name: r.name as string,
      shortName: r.short_name as string,
      kind: r.kind as Destination["kind"],
      floor: r.floor as Destination["floor"],
      location: r.location as string,
      ...(r.gender ? { gender: r.gender as Destination["gender"] } : {}),
      ...(r.facility_id ? { facilityId: r.facility_id as Destination["facilityId"] } : {}),
    }),
  );
  // Demo schools always use the current demo cameras (they are not editable), so a
  // database made by an older version picks up cameras added since.
  const zones = school.is_demo && isDemoCode(school.code) ? demoDirectory(school.code).zones : (rest.zones ?? []);
  return { ...rest, zones, school: { ...rest.school, name: school.name }, teachers, students, destinations };
}

/* ------------------------------------------------------------------ */
/* Working set                                                         */
/* ------------------------------------------------------------------ */

const parseAll = <T>(rows: unknown[]): T[] => (rows as { data_json: string }[]).map((r) => JSON.parse(r.data_json) as T);

interface Cached {
  rev: number;
  world: World;
}
const g = globalThis as unknown as { __realpassCache?: Map<string, Cached> };
const cache = (g.__realpassCache ??= new Map());

export function currentRev(db: Db, schoolId: string): number | null {
  const r = db.prepare("SELECT rev FROM school_runtime WHERE school_id = ?").get(schoolId) as { rev: number } | undefined;
  return r ? r.rev : null;
}

/**
 * Loads a school's working set. The result is cached per process and
 * revalidated against the stored revision, so several processes can share
 * one database safely.
 */
export function loadWorld(db: Db, schoolId: string): { world: World; rev: number } | null {
  const rt = db.prepare("SELECT rev, meta_json, sim_json FROM school_runtime WHERE school_id = ?").get(schoolId) as { rev: number; meta_json: string; sim_json: string } | undefined;
  if (!rt) return null;
  const hit = cache.get(schoolId);
  if (hit && hit.rev === rt.rev) return { world: hit.world, rev: rt.rev };

  const meta = JSON.parse(rt.meta_json) as Meta;
  const sim = JSON.parse(rt.sim_json) as SimState;
  const settingsRow = db.prepare("SELECT settings_json FROM school_settings WHERE school_id = ?").get(schoolId) as { settings_json: string };
  const now = Date.now() + meta.clockOffset;
  const passes = parseAll<Pass>(db.prepare("SELECT data_json FROM passes WHERE school_id = ? AND requested_at >= ? ORDER BY requested_at, rowid").all(schoolId, now - 45 * DAY));
  const alerts = parseAll<OpsAlert>(
    db.prepare("SELECT data_json FROM alerts WHERE school_id = ? AND (status <> 'resolved' OR updated_at >= ?) ORDER BY created_at DESC LIMIT 220").all(schoolId, now - 3 * DAY),
  );
  const audit = parseAll<AuditEntry>(db.prepare("SELECT data_json FROM audit_events WHERE school_id = ? ORDER BY at DESC, rowid DESC LIMIT 900").all(schoolId));
  const activity = parseAll<ActivityEvent>(db.prepare("SELECT data_json FROM activity_events WHERE school_id = ? ORDER BY at DESC, rowid DESC LIMIT 150").all(schoolId));
  const announcements = parseAll<Announcement>(db.prepare("SELECT data_json FROM announcements WHERE school_id = ? AND expires_at >= ? ORDER BY created_at DESC").all(schoolId, now - 14 * DAY));
  const exceptions = parseAll<StudentException>(db.prepare("SELECT data_json FROM student_exceptions WHERE school_id = ? ORDER BY rowid DESC").all(schoolId));
  const chat = parseAll<ChatMessage>(db.prepare("SELECT data_json FROM chat_messages WHERE school_id = ? ORDER BY at DESC, rowid DESC LIMIT 300").all(schoolId)).reverse();
  const coverage = parseAll<Coverage>(db.prepare("SELECT data_json FROM coverage WHERE school_id = ?").all(schoolId));

  const state: DemoState = {
    ...meta,
    visited: [],
    role: "admin",
    passes,
    activity,
    settings: JSON.parse(settingsRow.settings_json) as Settings,
    alerts,
    audit,
    announcements,
    exceptions,
    coverage,
    notifRead: { student: [], teacher: [], admin: [] },
    chat,
    chatReadAt: { teacher: 0, admin: 0 },
  };
  const world = { state, sim };
  afterCommit(db, () => cache.set(schoolId, { rev: rt.rev, world }));
  return { world, rev: rt.rev };
}

function changed<T extends { id: string }>(before: T[] | undefined, after: T[]): T[] {
  if (!before) return after;
  const prev = new Map(before.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const x of after) {
    const p = prev.get(x.id);
    if (p === x) continue;
    if (!p || JSON.stringify(p) !== JSON.stringify(x)) out.push(x);
  }
  return out;
}

/** Another request saved this school after this one loaded it. Saving anyway would erase that change. */
export class StaleSaveError extends Error {
  constructor() {
    super("The school's records changed while this was being saved. Please try again.");
  }
}

/**
 * Writes what changed between `before` and `after` and bumps the revision.
 * `rev` is the revision `before` was loaded at: if the stored one has moved
 * on, nothing is written. Pass `before = null` to write everything (seeding).
 */
export function saveWorld(db: Db, schoolId: string, before: World | null, after: World, rev: number): number {
  const s = after.state;
  if (s.schoolId !== schoolId) throw new Error("Refusing to save records into another school");
  const b = before?.state;
  const next = rev + 1;
  tx(db, () => {
    const meta: Meta = { version: s.version, schoolId: s.schoolId, sessionId: s.sessionId, sessionStart: s.sessionStart, clockOffset: s.clockOffset, dayStart: s.dayStart, seq: s.seq };
    const t = Date.now();
    if (b) {
      const r = db.prepare("UPDATE school_runtime SET rev = ?, meta_json = ?, sim_json = ?, updated_at = ? WHERE school_id = ? AND rev = ?").run(next, JSON.stringify(meta), JSON.stringify(after.sim), t, schoolId, rev);
      if (!r.changes) throw new StaleSaveError();
    } else {
      db.prepare("INSERT INTO school_runtime (school_id, rev, meta_json, sim_json, updated_at) VALUES (?, ?, ?, ?, ?)").run(schoolId, next, JSON.stringify(meta), JSON.stringify(after.sim), t);
    }
    if (!b || b.settings !== s.settings) {
      db.prepare("INSERT INTO school_settings (school_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (school_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at").run(
        schoolId,
        JSON.stringify(s.settings),
        t,
      );
      if (s.settings.general.schoolName.trim()) db.prepare("UPDATE schools SET name = ? WHERE id = ?").run(s.settings.general.schoolName.trim(), schoolId);
    }
    const passStmt = db.prepare(
      "INSERT INTO passes (school_id, id, student_id, teacher_id, destination_id, status, requested_at, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data_json = excluded.data_json",
    );
    for (const p of changed(b?.passes, s.passes)) passStmt.run(schoolId, p.id, p.studentId, p.teacherId, p.destinationId, p.status, p.requestedAt, t, JSON.stringify(p));
    const alertStmt = db.prepare(
      "INSERT INTO alerts (school_id, id, alert_key, type, status, created_at, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET status = excluded.status, type = excluded.type, updated_at = excluded.updated_at, data_json = excluded.data_json",
    );
    for (const a of changed(b?.alerts, s.alerts)) alertStmt.run(schoolId, a.id, a.key, a.type, a.status, a.createdAt, a.updatedAt, JSON.stringify(a));
    const annStmt = db.prepare(
      "INSERT INTO announcements (school_id, id, audience, created_at, expires_at, data_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET expires_at = excluded.expires_at, data_json = excluded.data_json",
    );
    for (const a of changed(b?.announcements, s.announcements)) annStmt.run(schoolId, a.id, a.audience, a.createdAt, a.expiresAt, JSON.stringify(a));
    const auditStmt = db.prepare("INSERT INTO audit_events (school_id, id, at, actor, action, target, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const e of changed(b?.audit, s.audit)) auditStmt.run(schoolId, e.id, e.at, e.actor, e.action, e.target, JSON.stringify(e));
    const actStmt = db.prepare("INSERT INTO activity_events (school_id, id, at, kind, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO NOTHING");
    for (const e of changed(b?.activity, s.activity)) actStmt.run(schoolId, e.id, e.at, e.kind, JSON.stringify(e));
    const excStmt = db.prepare(
      "INSERT INTO student_exceptions (school_id, id, student_id, data_json) VALUES (?, ?, ?, ?) ON CONFLICT (school_id, id) DO UPDATE SET data_json = excluded.data_json",
    );
    for (const e of changed(b?.exceptions, s.exceptions)) excStmt.run(schoolId, e.id, e.studentId, JSON.stringify(e));
    const chatStmt = db.prepare("INSERT INTO chat_messages (school_id, id, at, author, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO NOTHING");
    for (const m of changed(b?.chat, s.chat)) chatStmt.run(schoolId, m.id, m.at, m.author, JSON.stringify(m));
    if (!b || b.coverage !== s.coverage) {
      db.prepare("DELETE FROM coverage WHERE school_id = ?").run(schoolId);
      const covStmt = db.prepare("INSERT INTO coverage (school_id, teacher_id, data_json) VALUES (?, ?, ?)");
      for (const c of s.coverage) covStmt.run(schoolId, c.teacherId, JSON.stringify(c));
    }
    // Anonymous occupancy events (counts only: a direction and a time).
    const evStmt = db.prepare(
      "INSERT INTO occupancy_events (school_id, id, facility_id, at, direction, occupancy_after, source) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (school_id, id) DO NOTHING",
    );
    for (const [fid, f] of Object.entries(after.sim.facilities)) {
      const prevIds = new Set((before?.sim.facilities[fid as keyof typeof after.sim.facilities]?.events ?? []).map((e) => e.id));
      for (const e of f.events) {
        if (prevIds.has(e.id)) continue;
        const source = e.direction === "correction" ? "staff" : after.sim.mode === "hardware" ? "hardware" : "simulated";
        evStmt.run(schoolId, `${e.id}@${e.at}`, fid, e.at, e.direction, e.occupancyAfter, source);
      }
    }
    afterCommit(db, () => cache.set(schoolId, { rev: next, world: after }));
  });
  return next;
}

/** Removes everything a school holds except the school, its people and accounts (demo reset). */
export function clearSchoolRecords(db: Db, schoolId: string) {
  tx(db, () => {
    for (const table of ["passes", "alerts", "announcements", "audit_events", "activity_events", "student_exceptions", "chat_messages", "coverage", "occupancy_events", "user_state", "school_runtime", "school_settings"]) {
      db.prepare(`DELETE FROM ${table} WHERE school_id = ?`).run(schoolId);
    }
  });
  cache.delete(schoolId);
}

/** Applies the school's own retention settings. */
export function purgeExpired(db: Db, schoolId: string, settings: Settings, schoolNow: number) {
  const p = settings.privacy;
  db.prepare("DELETE FROM occupancy_events WHERE school_id = ? AND at < ?").run(schoolId, schoolNow - p.anonymousEventRetentionHours * 60 * 60_000);
  db.prepare("DELETE FROM passes WHERE school_id = ? AND requested_at < ?").run(schoolId, schoolNow - p.passRecordRetentionDays * DAY);
  db.prepare("DELETE FROM audit_events WHERE school_id = ? AND at < ?").run(schoolId, schoolNow - p.auditRetentionYears * 365 * DAY);
  db.prepare("DELETE FROM access_events WHERE school_id = ? AND at < ?").run(schoolId, Date.now() - p.auditRetentionYears * 365 * DAY);
  db.prepare("DELETE FROM activity_events WHERE school_id = ? AND at < ?").run(schoolId, schoolNow - p.passRecordRetentionDays * DAY);
}

/* ------------------------------------------------------------------ */
/* Per-person state                                                    */
/* ------------------------------------------------------------------ */

export function loadUserState(db: Db, schoolId: string, userId: string): UserState {
  const r = db.prepare("SELECT data_json FROM user_state WHERE school_id = ? AND user_id = ?").get(schoolId, userId) as { data_json: string } | undefined;
  return r ? (JSON.parse(r.data_json) as UserState) : { visited: [], notifRead: [] };
}

export function saveUserState(db: Db, schoolId: string, userId: string, u: UserState) {
  db.prepare("INSERT INTO user_state (school_id, user_id, data_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (school_id, user_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at").run(
    schoolId,
    userId,
    JSON.stringify({ visited: u.visited.slice(-200), notifRead: u.notifRead.slice(-600), chatReadAt: u.chatReadAt }),
    Date.now(),
  );
}

/** Puts one person's read/visited state into the working set for their role. */
export function withUserState(state: DemoState, role: Role, u: UserState): DemoState {
  return {
    ...state,
    role,
    visited: u.visited,
    notifRead: { student: [], teacher: [], admin: [], [role]: u.notifRead },
    chatReadAt: { teacher: role === "teacher" ? u.chatReadAt ?? 0 : 0, admin: role === "admin" ? u.chatReadAt ?? 0 : 0 },
  };
}

export function extractUserState(state: DemoState, role: Role): UserState {
  return { visited: state.visited, notifRead: state.notifRead[role] ?? [], chatReadAt: role === "student" ? undefined : state.chatReadAt[role] };
}
