/**
 * School records in the database. Everything here runs inside inSchool()
 * (db.ts), so PostgreSQL itself limits it to one school. The queries name the
 * school as well: two independent checks, and the indexes start with it.
 *
 * A school's working set (recent passes, open alerts, latest history, settings,
 * simulation) is assembled into the same DemoState shape the app already uses,
 * changed by the shared reducer, and written back as the rows that changed.
 *
 * Entries that fall out of the working set stay in the database until the
 * school's retention settings remove them (see purgeExpired).
 */
import { demoDirectory, isDemoCode } from "@/lib/demo-schools";
import type { FacilityMeta, SchoolDirectory } from "@/lib/school";
import { sortFloors, type Area, type AreaKind, type Building, type Floor } from "@/lib/building";
import type { SimState, World } from "@/lib/engine";
import type { AreaCheck, Announcement, AuditEntry, ChatMessage, Coverage, DemoState, Destination, OpsAlert, Pass, Role, Settings, Student, StudentException, Teacher, ActivityEvent, SecureMode } from "@/lib/types";
import { toJson, type Db, type Queryable, type Tx } from "./db";
import { forgetBathroomVisits } from "./bathroom-privacy";
import { LIVE_SQL, liveOf, withLive, type LiveRow } from "./live";

const DAY = 24 * 60 * 60_000;

/** What anyone may know about a school from its code. */
export interface SchoolName {
  id: string;
  code: string;
  name: string;
  is_demo: boolean;
}

export interface SchoolRow extends SchoolName {
  sim_mode: "simulated" | "hardware";
  directory_json: StoredDirectory;
  roster_rev: number;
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
  secure?: SecureMode;
  checks?: Record<string, AreaCheck>;
}

/** Per-person view state: what they have read and opened. */
export interface UserState {
  visited: string[];
  notifRead: string[];
  chatReadAt?: number;
}

/**
 * Inserts many rows with one statement. `columns` maps each column to its
 * PostgreSQL type. The rows travel as one JSON value, never as SQL text.
 * Table and column names come from this file only.
 */
export async function insertRows(t: Queryable, table: string, columns: Record<string, string>, rows: Record<string, unknown>[], onConflict = "") {
  if (!rows.length) return;
  const names = Object.keys(columns);
  // The simulation makes times with fractions of a millisecond; these columns hold whole ones.
  const times = names.filter((n) => columns[n] === "bigint");
  if (times.length) rows = rows.map((r) => ({ ...r, ...Object.fromEntries(times.map((n) => [n, r[n] == null ? null : Math.round(r[n] as number)])) }));
  await t.run(
    `INSERT INTO ${table} (${names.join(", ")})
     SELECT ${names.join(", ")} FROM ROWS FROM (jsonb_to_recordset($1::jsonb) AS (${names.map((n) => `${n} ${columns[n]}`).join(", ")})) WITH ORDINALITY ORDER BY ordinality ${onConflict}`,
    [toJson(rows)],
  );
}

/* ------------------------------------------------------------------ */
/* Schools and directory                                               */
/* ------------------------------------------------------------------ */

/** Works without a school set: the code is how the school is found in the first place. */
export function findSchoolByCode(db: Db | Queryable, code: string): Promise<SchoolName | undefined> {
  return db.one<SchoolName>("SELECT * FROM school_by_code($1)", [code]);
}

export function getSchool(t: Tx, schoolId: string): Promise<SchoolRow | undefined> {
  return t.one<SchoolRow>("SELECT * FROM schools WHERE id = $1", [schoolId]);
}

const TEACHER_COLUMNS = { school_id: "text", id: "text", name: "text", display_name: "text", subject: "text", room: "text", floor: "int" };
const STUDENT_COLUMNS = { school_id: "text", id: "text", first_name: "text", last_name: "text", grade: "int", teacher_id: "text", restroom: "text" };
const teacherRow = (schoolId: string, t: Teacher) => ({ school_id: schoolId, id: t.id, name: t.name, display_name: t.displayName, subject: t.subject, room: t.room, floor: t.floor });
const studentRow = (schoolId: string, s: Student) => ({ school_id: schoolId, id: s.id, first_name: s.firstName, last_name: s.lastName, grade: s.grade, teacher_id: s.teacherId || null, restroom: s.restroom ?? null });

export async function insertSchool(t: Tx, dir: SchoolDirectory, simMode: "simulated" | "hardware", now: number) {
  const { teachers, students, destinations, buildings, floors, areas, ...rest } = dir;
  const id = dir.school.id;
  await t.run("INSERT INTO schools (id, code, name, is_demo, sim_mode, directory_json, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)", [id, dir.school.code, dir.school.name, dir.school.demo, simMode, toJson(rest), now]);
  await insertRows(t, "teachers", TEACHER_COLUMNS, teachers.map((x) => teacherRow(id, x)));
  await insertRows(t, "students", STUDENT_COLUMNS, students.map((x) => studentRow(id, x)));
  await insertRows(
    t,
    "destinations",
    { school_id: "text", id: "text", name: "text", short_name: "text", kind: "text", floor: "int", location: "text", gender: "text", facility_id: "text" },
    destinations.map((d) => ({ school_id: id, id: d.id, name: d.name, short_name: d.shortName, kind: d.kind, floor: d.floor, location: d.location, gender: d.gender ?? null, facility_id: d.facilityId ?? null })),
  );
  // Demo schools have a fixed building that comes from the code (demoDirectory).
  if (dir.school.demo) return;
  await insertRows(t, "buildings", { school_id: "text", id: "text", name: "text" }, buildings.map((b) => ({ school_id: id, ...b })));
  await insertRows(t, "floors", { school_id: "text", number: "int", building_id: "text", level: "int", name: "text" }, floors.map((f) => ({ school_id: id, number: f.number, building_id: f.buildingId, level: f.level, name: f.name })));
  await insertRows(t, "areas", { school_id: "text", id: "text", kind: "text", floor: "int", name: "text", capacity: "int", add_cameras: "boolean" }, areas.map((a) => ({ school_id: id, id: a.id, kind: a.kind, floor: a.floor, name: a.name, capacity: a.capacity ?? null, add_cameras: a.addCameras ?? false })));
}

/** A real school's building, from its own tables. */
async function loadBuilding(t: Tx, schoolId: string): Promise<{ buildings: Building[]; floors: Floor[]; areas: Area[] }> {
  const buildings = await t.all<Building>("SELECT id, name FROM buildings WHERE school_id = $1 ORDER BY seq", [schoolId]);
  const floors = (await t.all<{ number: number; building_id: string; level: number; name: string }>("SELECT number, building_id, level, name FROM floors WHERE school_id = $1", [schoolId])).map((f) => ({ number: f.number, buildingId: f.building_id, level: f.level, name: f.name }));
  const areas = (await t.all<{ id: string; kind: AreaKind; floor: number; name: string; capacity: number | null; add_cameras: boolean }>("SELECT id, kind, floor, name, capacity, add_cameras FROM areas WHERE school_id = $1 AND removed_at IS NULL ORDER BY seq", [schoolId])).map(
    (a): Area => ({ id: a.id, kind: a.kind, floor: a.floor, name: a.name, ...(a.capacity ? { capacity: a.capacity } : {}), ...(a.add_cameras ? { addCameras: true } : {}) }),
  );
  return { buildings, floors: sortFloors(floors, buildings), areas };
}

/** What the count rules need to know about a real bathroom. The simulation numbers don't apply. */
const facilityOf = (d: Destination): FacilityMeta => ({ id: d.facilityId!, name: d.name, floor: d.floor, sensorId: "", sensorLocation: "", baseRate: 0, currentLift: 1, missRate: 0 });

/** Call after changing teachers or students, so every server and browser notices. */
export async function rosterChanged(t: Tx) {
  await t.run("UPDATE schools SET roster_rev = roster_rev + 1 WHERE id = $1", [t.schoolId]);
}

export async function upsertTeachers(t: Tx, list: Teacher[]) {
  await insertRows(t, "teachers", TEACHER_COLUMNS, list.map((x) => teacherRow(t.schoolId!, x)), "ON CONFLICT (school_id, id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name, subject = excluded.subject, room = excluded.room, floor = excluded.floor");
  await rosterChanged(t);
}

export async function upsertStudents(t: Tx, list: Student[]) {
  await insertRows(t, "students", STUDENT_COLUMNS, list.map((x) => studentRow(t.schoolId!, x)), "ON CONFLICT (school_id, id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, grade = excluded.grade, teacher_id = excluded.teacher_id, restroom = excluded.restroom");
  await rosterChanged(t);
}

export async function loadDirectory(t: Tx, school: SchoolRow): Promise<SchoolDirectory> {
  const key = `${school.roster_rev}:${school.name}`;
  const hit = cacheOf(school.id).directory;
  if (hit?.key === key) return hit.dir;
  const rest = school.directory_json;
  // Someone who left keeps their row, so older passes still show a name.
  const people = (table: "teachers" | "students", link: "teacher_id" | "student_id") =>
    t.all(`SELECT p.*, NOT EXISTS (SELECT 1 FROM memberships m WHERE m.school_id = p.school_id AND m.${link} = p.id AND m.status = 'active') AND NOT $2 AS left FROM ${table} p WHERE p.school_id = $1 ORDER BY p.seq`, [school.id, school.is_demo]);
  const teachers = (await people("teachers", "teacher_id")).map(
    (r): Teacher => ({ id: r.id as string, name: r.name as string, displayName: r.display_name as string, subject: r.subject as string, room: r.room as string, floor: r.floor as Teacher["floor"], ...(r.left ? { left: true } : {}) }),
  );
  const students = (await people("students", "student_id")).map(
    (r): Student => ({ id: r.id as string, firstName: r.first_name as string, lastName: r.last_name as string, grade: r.grade as Student["grade"], teacherId: (r.teacher_id as string | null) ?? "", ...(r.restroom ? { restroom: r.restroom as Student["restroom"] } : {}), ...(r.left ? { left: true } : {}) }),
  );
  const places = (await t.all("SELECT * FROM destinations WHERE school_id = $1 ORDER BY seq", [school.id])).map((r) => ({
    gone: r.removed_at !== null,
    place: {
      id: r.id as string,
      name: r.name as string,
      shortName: r.short_name as string,
      kind: r.kind as Destination["kind"],
      floor: r.floor as Destination["floor"],
      location: r.location as string,
      ...(r.gender ? { gender: r.gender as Destination["gender"] } : {}),
      ...(r.facility_id ? { facilityId: r.facility_id as Destination["facilityId"] } : {}),
    } as Destination,
  }));
  const destinations = places.filter((p) => !p.gone).map((p) => p.place);
  const base = { ...rest, rev: school.roster_rev, school: { ...rest.school, name: school.name }, teachers, students, destinations };
  let dir: SchoolDirectory;
  if (school.is_demo && isDemoCode(school.code)) {
    // Demo schools always use the current demo building (it can't be edited), so a
    // database made by an older version picks up what was changed since.
    const { zones, sensors, doorwaySensors, facilities, buildings, floors, areas } = demoDirectory(school.code);
    dir = { ...base, zones, sensors, doorwaySensors, facilities, buildings, floors, areas };
  } else {
    const oldPlaces = places.filter((p) => p.gone).map((p) => p.place);
    dir = { ...base, ...(await loadBuilding(t, school.id)), oldPlaces, facilities: destinations.filter((d) => d.facilityId).map(facilityOf), zones: [], sensors: [], doorwaySensors: [] };
  }
  t.afterCommit(() => (cacheOf(school.id).directory = { key, dir }));
  return dir;
}

/* ------------------------------------------------------------------ */
/* Working set                                                         */
/* ------------------------------------------------------------------ */

/**
 * What this server remembers about each school, so an unchanged school isn't
 * read again for every request. It is only used after comparing its number
 * with the one stored in the database, so several servers can share one
 * database. Never change these objects: make new ones.
 */
interface Remembered {
  world?: { rev: number; world: World };
  directory?: { key: string; dir: SchoolDirectory };
}
const g = globalThis as unknown as { __realpassCache?: Map<string, Remembered> };
const cache = (g.__realpassCache ??= new Map());

function cacheOf(schoolId: string): Remembered {
  let c = cache.get(schoolId);
  if (!c) cache.set(schoolId, (c = {}));
  return c;
}

const list = async <T>(t: Tx, sql: string, params: unknown[]) => (await t.all<{ data_json: T }>(sql, params)).map((r) => r.data_json);

export async function currentRev(t: Tx, schoolId: string): Promise<number | null> {
  return (await t.one<{ rev: number }>("SELECT rev FROM school_runtime WHERE school_id = $1", [schoolId]))?.rev ?? null;
}

/**
 * Everything needed to show one person their school again, when nothing
 * changed since this server last loaded it. One query, no waiting. Null means:
 * something changed, load it the careful way (withSchool).
 */
export async function unchangedView(t: Tx, schoolId: string, userId: string): Promise<{ world: World; dir: SchoolDirectory; school: SchoolRow; user: UserState } | null> {
  const { world, directory } = cacheOf(schoolId);
  if (!world || !directory) return null;
  const r = await t.one<SchoolRow & { rev: number; user_state: UserState | null; live: LiveRow }>(
    `SELECT s.*, r.rev, u.data_json AS user_state, ${LIVE_SQL} AS live FROM schools s JOIN school_runtime r ON r.school_id = s.id LEFT JOIN user_state u ON u.school_id = s.id AND u.user_id = $2 WHERE s.id = $1`,
    [schoolId, userId],
  );
  if (!r || r.rev !== world.rev || directory.key !== `${r.roster_rev}:${r.name}`) return null;
  const now = world.world.sim.mode === "hardware" ? liveOf(world.world, r.live) : world.world;
  return { world: now, dir: directory.dir, school: r, user: r.user_state ?? NOTHING_READ };
}
const NOTHING_READ: UserState = { visited: [], notifRead: [] };

/** The school's working set, and the revision it was loaded at. */
export async function loadWorld(t: Tx, schoolId: string): Promise<{ world: World; rev: number } | null> {
  const rev = await currentRev(t, schoolId);
  if (rev === null) return null;
  const hit = cacheOf(schoolId).world;
  if (hit?.rev === rev) return hit;

  const rt = (await t.one<{ rev: number; meta_json: Meta; sim_json: SimState }>("SELECT rev, meta_json, sim_json FROM school_runtime WHERE school_id = $1", [schoolId]))!;
  const settings = (await t.one<{ settings_json: Settings }>("SELECT settings_json FROM school_settings WHERE school_id = $1", [schoolId]))!.settings_json;
  const now = Date.now() + rt.meta_json.clockOffset;
  const passes = await list<Pass>(t, "SELECT data_json FROM passes WHERE school_id = $1 AND requested_at >= $2 ORDER BY requested_at, seq", [schoolId, now - 45 * DAY]);
  const alerts = await list<OpsAlert>(t, "SELECT data_json FROM alerts WHERE school_id = $1 AND (status <> 'resolved' OR updated_at >= $2) ORDER BY created_at DESC LIMIT 220", [schoolId, now - 3 * DAY]);
  const audit = await list<AuditEntry>(t, "SELECT data_json FROM audit_events WHERE school_id = $1 ORDER BY at DESC, seq DESC LIMIT 900", [schoolId]);
  const activity = await list<ActivityEvent>(t, "SELECT data_json FROM activity_events WHERE school_id = $1 ORDER BY at DESC, seq DESC LIMIT 150", [schoolId]);
  const announcements = await list<Announcement>(t, "SELECT data_json FROM announcements WHERE school_id = $1 AND expires_at >= $2 ORDER BY created_at DESC", [schoolId, now - 14 * DAY]);
  const exceptions = await list<StudentException>(t, "SELECT data_json FROM student_exceptions WHERE school_id = $1 ORDER BY seq DESC", [schoolId]);
  const chat = (await list<ChatMessage>(t, "SELECT data_json FROM chat_messages WHERE school_id = $1 ORDER BY at DESC, seq DESC LIMIT 300", [schoolId])).reverse();
  const coverage = await list<Coverage>(t, "SELECT data_json FROM coverage WHERE school_id = $1", [schoolId]);

  const state: DemoState = {
    ...rt.meta_json,
    visited: [],
    role: "admin",
    passes,
    activity,
    settings,
    alerts,
    audit,
    announcements,
    exceptions,
    coverage,
    notifRead: { student: [], teacher: [], monitor: [], admin: [] },
    chat,
    chatReadAt: { teacher: 0, admin: 0 },
  };
  const loaded = { world: { state, sim: rt.sim_json }, rev };
  t.afterCommit(() => (cacheOf(schoolId).world = loaded));
  return loaded;
}

function changed<T extends { id: string }>(before: T[] | undefined, after: T[]): T[] {
  if (!before) return after;
  if (before === after) return [];
  const prev = new Map(before.map((x) => [x.id, x]));
  return after.filter((x) => {
    const p = prev.get(x.id);
    return p !== x && (!p || JSON.stringify(p) !== JSON.stringify(x));
  });
}

/** Another request saved this school after this one loaded it. Saving anyway would erase that change. */
export class StaleSaveError extends Error {
  constructor() {
    super("The school's records changed while this was being saved. Please try again.");
  }
}

const metaOf = (s: DemoState): Meta => ({ version: s.version, schoolId: s.schoolId, sessionId: s.sessionId, sessionStart: s.sessionStart, clockOffset: s.clockOffset, dayStart: s.dayStart, seq: s.seq, secure: s.secure, checks: s.checks });
const SHARED: (keyof DemoState)[] = ["passes", "activity", "settings", "alerts", "audit", "announcements", "exceptions", "coverage", "chat"];

/** True when nothing that is stored differs. Clock ticks alone don't count. */
export function sameWorld(a: World, b: World): boolean {
  const timeless = (w: World) => JSON.stringify([metaOf(w.state), { ...w.sim, lastTick: 0, timers: 0, live: 0 }]);
  return SHARED.every((k) => a.state[k] === b.state[k] || JSON.stringify(a.state[k]) === JSON.stringify(b.state[k])) && (a.sim === b.sim || timeless(a) === timeless(b));
}

/**
 * Writes what changed between `before` and `after` and bumps the revision.
 * `rev` is the revision `before` was loaded at: if the stored one has moved
 * on, nothing is written. Pass `before = null` to write everything (seeding).
 */
export async function saveWorld(t: Tx, schoolId: string, before: World | null, world: World, rev: number): Promise<number> {
  // What devices say about themselves is read for each request and isn't part of the records.
  const after = withLive(world, undefined);
  const s = after.state;
  if (s.schoolId !== schoolId) throw new Error("Refusing to save records into another school");
  const b = before?.state;
  const next = rev + 1;
  const now = Date.now();
  const school = { school_id: schoolId };

  const saved = await t.run(
    b
      ? "UPDATE school_runtime SET rev = $2, meta_json = $3, sim_json = $4, updated_at = $5 WHERE school_id = $1 AND rev = $2 - 1"
      : "INSERT INTO school_runtime (school_id, rev, meta_json, sim_json, updated_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (school_id) DO UPDATE SET rev = excluded.rev, meta_json = excluded.meta_json, sim_json = excluded.sim_json, updated_at = excluded.updated_at",
    [schoolId, next, toJson(metaOf(s)), toJson(after.sim), now],
  );
  if (!saved) throw new StaleSaveError();

  if (!b || b.settings !== s.settings) {
    await t.run("INSERT INTO school_settings (school_id, settings_json, updated_at) VALUES ($1, $2, $3) ON CONFLICT (school_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at", [schoolId, toJson(s.settings), now]);
    const name = s.settings.general.schoolName.trim();
    if (name) await t.run("UPDATE schools SET name = $2 WHERE id = $1 AND name <> $2", [schoolId, name]);
  }
  await insertRows(
    t,
    "passes",
    { school_id: "text", id: "text", student_id: "text", teacher_id: "text", destination_id: "text", status: "text", requested_at: "bigint", updated_at: "bigint", data_json: "jsonb" },
    changed(b?.passes, s.passes).map((p) => ({ ...school, id: p.id, student_id: p.studentId || null, teacher_id: p.teacherId, destination_id: p.destinationId, status: p.status, requested_at: p.requestedAt, updated_at: now, data_json: p })),
    "ON CONFLICT (school_id, id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data_json = excluded.data_json",
  );
  await insertRows(
    t,
    "alerts",
    { school_id: "text", id: "text", alert_key: "text", type: "text", status: "text", created_at: "bigint", updated_at: "bigint", data_json: "jsonb" },
    changed(b?.alerts, s.alerts).map((a) => ({ ...school, id: a.id, alert_key: a.key, type: a.type, status: a.status, created_at: a.createdAt, updated_at: a.updatedAt, data_json: a })),
    "ON CONFLICT (school_id, id) DO UPDATE SET status = excluded.status, type = excluded.type, updated_at = excluded.updated_at, data_json = excluded.data_json",
  );
  await insertRows(
    t,
    "announcements",
    { school_id: "text", id: "text", audience: "text", created_at: "bigint", expires_at: "bigint", data_json: "jsonb" },
    changed(b?.announcements, s.announcements).map((a) => ({ ...school, id: a.id, audience: a.audience, created_at: a.createdAt, expires_at: a.expiresAt, data_json: a })),
    "ON CONFLICT (school_id, id) DO UPDATE SET expires_at = excluded.expires_at, data_json = excluded.data_json",
  );
  // The app holds these newest first; oldest first here, so "seq" follows time.
  await insertRows(
    t,
    "audit_events",
    { school_id: "text", id: "text", at: "bigint", actor: "text", action: "text", target: "text", data_json: "jsonb" },
    changed(b?.audit, s.audit).reverse().map((e) => ({ ...school, id: e.id, at: e.at, actor: e.actor, action: e.action, target: e.target, data_json: e })),
  );
  await insertRows(
    t,
    "activity_events",
    { school_id: "text", id: "text", at: "bigint", kind: "text", data_json: "jsonb" },
    changed(b?.activity, s.activity).reverse().map((e) => ({ ...school, id: e.id, at: e.at, kind: e.kind, data_json: e })),
    "ON CONFLICT (school_id, id) DO NOTHING",
  );
  await insertRows(
    t,
    "student_exceptions",
    { school_id: "text", id: "text", student_id: "text", data_json: "jsonb" },
    changed(b?.exceptions, s.exceptions).reverse().map((e) => ({ ...school, id: e.id, student_id: e.studentId, data_json: e })),
    "ON CONFLICT (school_id, id) DO UPDATE SET data_json = excluded.data_json",
  );
  await insertRows(
    t,
    "chat_messages",
    { school_id: "text", id: "text", at: "bigint", author: "text", data_json: "jsonb" },
    changed(b?.chat, s.chat).map((m) => ({ ...school, id: m.id, at: m.at, author: m.author, data_json: m })),
    "ON CONFLICT (school_id, id) DO NOTHING",
  );
  if (!b || b.coverage !== s.coverage) {
    await t.run("DELETE FROM coverage WHERE school_id = $1", [schoolId]);
    await insertRows(t, "coverage", { school_id: "text", teacher_id: "text", data_json: "jsonb" }, s.coverage.map((c) => ({ ...school, teacher_id: c.teacherId, data_json: c })));
  }
  // Anonymous occupancy events (counts only: a direction and a time).
  await insertRows(
    t,
    "occupancy_events",
    { school_id: "text", id: "text", facility_id: "text", at: "bigint", direction: "text", occupancy_after: "int", source: "text" },
    Object.entries(after.sim.facilities).flatMap(([fid, f]) => {
      const prev = new Set((before?.sim.facilities[fid as keyof typeof after.sim.facilities]?.events ?? []).map((e) => e.id));
      return f.events
        .filter((e) => !prev.has(e.id))
        .map((e) => ({ ...school, id: `${e.id}@${e.at}`, facility_id: fid, at: e.at, direction: e.direction, occupancy_after: e.occupancyAfter, source: e.direction === "correction" ? "staff" : after.sim.mode === "hardware" ? "hardware" : "simulated" }));
    }),
    "ON CONFLICT (school_id, id) DO NOTHING",
  );
  t.afterCommit(() => (cacheOf(schoolId).world = { rev: next, world: after }));
  return next;
}

/** Removes everything a demo school holds except the school, its people and accounts (demo reset). */
export async function clearDemoRecords(t: Tx, schoolId: string) {
  for (const table of ["passes", "alerts", "announcements", "activity_events", "student_exceptions", "chat_messages", "coverage", "occupancy_events", "user_state"]) {
    await t.run(`DELETE FROM ${table} WHERE school_id = $1`, [schoolId]);
  }
  await t.one("SELECT clear_demo_history()");
}

/** Applies the school's own retention settings. Lock the school first. Returns how many records went. */
export async function purgeExpired(t: Tx, schoolId: string, settings: Settings, schoolNow: number): Promise<number> {
  const p = settings.privacy;
  const passesFrom = schoolNow - p.passRecordRetentionDays * DAY;
  let gone = 0;
  const del = async (sql: string, before: number) => void (gone += await t.run(sql, [schoolId, before]));
  await del("DELETE FROM occupancy_events WHERE school_id = $1 AND at < $2", schoolNow - p.anonymousEventRetentionHours * 60 * 60_000);
  await del("DELETE FROM passes WHERE school_id = $1 AND requested_at < $2 AND status NOT IN ('active', 'pending')", passesFrom);
  await del("DELETE FROM activity_events WHERE school_id = $1 AND at < $2", passesFrom);
  gone += await forgetBathroomVisits(t, schoolNow);
  // Things that mention people live as long as the passes they are about.
  await del("DELETE FROM alerts WHERE school_id = $1 AND updated_at < $2", passesFrom);
  await del("DELETE FROM chat_messages WHERE school_id = $1 AND at < $2", passesFrom);
  await del("DELETE FROM announcements WHERE school_id = $1 AND expires_at < $2", passesFrom);
  await del("DELETE FROM student_exceptions WHERE school_id = $1 AND coalesce(data_json->>'revokedAt', data_json->>'expiresAt')::numeric < $2", passesFrom);
  const years = p.auditRetentionYears * 365 * DAY;
  await t.one("SELECT purge_history($1, $2)", [schoolNow - years, Date.now() - years]);
  // Servers may still remember what was just removed: a new number makes them load again.
  if (gone) await t.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = $1", [schoolId]);
  return gone;
}

/* ------------------------------------------------------------------ */
/* Per-person state                                                    */
/* ------------------------------------------------------------------ */

export async function loadUserState(t: Tx, schoolId: string, userId: string): Promise<UserState> {
  const r = await t.one<{ data_json: UserState }>("SELECT data_json FROM user_state WHERE school_id = $1 AND user_id = $2", [schoolId, userId]);
  return r?.data_json ?? NOTHING_READ;
}

export async function saveUserState(t: Tx, schoolId: string, userId: string, u: UserState) {
  await t.run("INSERT INTO user_state (school_id, user_id, data_json, updated_at) VALUES ($1, $2, $3, $4) ON CONFLICT (school_id, user_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at", [
    schoolId,
    userId,
    toJson({ visited: u.visited.slice(-200), notifRead: u.notifRead.slice(-600), chatReadAt: u.chatReadAt }),
    Date.now(),
  ]);
}

/** Puts one person's read/visited state into the working set for their role. */
export function withUserState(state: DemoState, role: Role, u: UserState): DemoState {
  return {
    ...state,
    role,
    visited: u.visited,
    notifRead: { student: [], teacher: [], monitor: [], admin: [], [role]: u.notifRead },
    chatReadAt: { teacher: role === "teacher" ? u.chatReadAt ?? 0 : 0, admin: role === "admin" ? u.chatReadAt ?? 0 : 0 },
  };
}

export function extractUserState(state: DemoState, role: Role): UserState {
  return { visited: state.visited, notifRead: state.notifRead[role] ?? [], chatReadAt: role === "teacher" || role === "admin" ? state.chatReadAt[role] : undefined };
}
