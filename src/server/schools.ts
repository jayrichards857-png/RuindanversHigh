/**
 * School lifecycle and the per-request unit of work.
 *
 * withSchool(): for the session's school only, install that school's
 * directory, load its records, bring time forward, run the caller's change,
 * save what changed and return a snapshot for that person's role. It is fully
 * synchronous, so no other request can run in the middle of it.
 */
import { demoDirectory, demoSchoolSettings, DEMO_CODES, type DemoCode } from "@/lib/demo-schools";
import { createSim, step, type World } from "@/lib/engine";
import { applyDirectory, TEMPLATE_DIRECTORY, type SchoolDirectory } from "@/lib/school";
import { lastBell, minuteOfDay, scheduleForDate, setActiveSchedule } from "@/lib/schedule";
import { STATE_VERSION, createInitialState } from "@/lib/seed";
import { syncDirectory } from "@/lib/school";
import type { Role } from "@/lib/types";
import { SERVER_COMMAND, recordAccess } from "./access-log";
import { hashPassword, newId, newToken, refreshSession, sha256, type Session } from "./auth";
import { tx, type Db } from "./db";
import { clearSchoolRecords, currentRev, extractUserState, findSchoolByCode, getSchool, insertSchool, loadDirectory, loadUserState, loadWorld, purgeExpired, saveUserState, saveWorld, withUserState } from "./repo";
import { buildSnapshot, type Snapshot } from "./snapshot";

const MIN = 60_000;
const HOUR = 60 * MIN;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Milliseconds to add to UTC so that UTC wall-clock fields show local time in `timeZone`. */
export function tzOffsetMs(timeZone: string, at = Date.now()): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return Math.round((wall - at) / MIN) * MIN;
}

/* ------------------------------------------------------------------ */
/* Seeding                                                             */
/* ------------------------------------------------------------------ */

const DEMO_ACCOUNTS: { role: Role; label: string }[] = [
  { role: "student", label: "student" },
  { role: "teacher", label: "teacher" },
  { role: "admin", label: "admin" },
];

function freshDemoWorld(dir: SchoolDirectory, code: DemoCode, realNow: number): World {
  applyDirectory(dir);
  const state = createInitialState(realNow, { customize: (s) => demoSchoolSettings(code, s) });
  setActiveSchedule(state.settings.schedule, state.dayStart);
  return { state, sim: createSim(state, "simulated", realNow) };
}

/** Creates any of the three demo schools that do not exist yet. Idempotent. */
export function seedDemoSchools(db: Db, realNow = Date.now()): string[] {
  const created: string[] = [];
  for (const code of DEMO_CODES) {
    if (findSchoolByCode(db, code)) continue;
    const dir = demoDirectory(code);
    tx(db, () => {
      if (findSchoolByCode(db, code)) return; // another server created it while this one waited
      insertSchool(db, dir, "simulated", realNow);
      for (const a of DEMO_ACCOUNTS) {
        const userId = `demo_${dir.school.id}_${a.label}`;
        const name = a.role === "admin" ? dir.personas.admin.name : a.role === "teacher" ? dir.teachers.find((t) => t.id === dir.personas.teacherId)!.displayName : (() => {
          const s = dir.students.find((x) => x.id === dir.personas.studentId)!;
          return `${s.firstName} ${s.lastName}`;
        })();
        db.prepare("INSERT INTO users (id, email, name, password_hash, is_demo, created_at) VALUES (?, NULL, ?, NULL, 1, ?)").run(userId, `${name} (demo ${a.label})`, realNow);
        db.prepare("INSERT INTO memberships (id, school_id, user_id, role, student_id, teacher_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)").run(
          `m_${userId}`,
          dir.school.id,
          userId,
          a.role,
          a.role === "student" ? dir.personas.studentId : null,
          a.role === "teacher" ? dir.personas.teacherId : null,
          realNow,
        );
      }
      saveWorld(db, dir.school.id, null, freshDemoWorld(dir, code, realNow), 0);
      created.push(code);
    });
  }
  return created;
}

/** Demo reset: wipes the demo school's records and seeds a fresh simulated day. Demo schools only. */
export function resetDemoSchool(db: Db, schoolId: string, realNow = Date.now()) {
  const school = getSchool(db, schoolId);
  if (!school || !school.is_demo) throw new HttpError(403, "Only demo schools can be reset.");
  const dir = loadDirectory(db, schoolId);
  const world = freshDemoWorld(dir, school.code as DemoCode, realNow);
  tx(db, () => {
    // Keep counting up: another server may still remember the old numbers.
    const rev = currentRev(db, schoolId) ?? 0;
    clearSchoolRecords(db, schoolId);
    saveWorld(db, schoolId, null, world, rev);
  });
}

export interface NewSchool {
  name: string;
  code: string;
  timezone: string;
  adminEmail: string;
  adminName?: string;
}

/**
 * Creates a real (non-demo) school: building template, default rules, no
 * people and no records, plus a one-time invitation for its first
 * administrator. Returns the invitation token. There is no default password.
 */
export function createRealSchool(db: Db, input: NewSchool, realNow = Date.now()): { schoolId: string; inviteToken: string } {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,30}$/.test(code)) throw new HttpError(400, "School code: 3 to 31 letters, numbers or dashes.");
  if (code.startsWith("RPS-DEMO")) throw new HttpError(400, "Codes starting with RPS-DEMO are reserved for demo schools.");
  if (findSchoolByCode(db, code)) throw new HttpError(409, "That school code is already in use.");
  tzOffsetMs(input.timezone); // throws on an invalid time zone
  const schoolId = `sch_${sha256(code + realNow).slice(0, 16)}`;
  const t = TEMPLATE_DIRECTORY;
  const dir: SchoolDirectory = {
    ...JSON.parse(JSON.stringify(t)),
    school: { id: schoolId, code, name: input.name.trim(), district: "", districtId: "", enrollment: 0, demo: false, timezone: input.timezone },
    personas: { studentId: "", teacherId: "", admin: { name: "Administrator", title: "Administrator", short: "Administrator" } },
    teachers: [],
    students: [],
    substitutes: [],
    adminStaff: [],
    chatStaff: [],
    // A real school starts with no cameras or hallway counters: nothing is
    // shown as monitored until approved hardware reports.
    cameras: [],
    sensors: [],
    zones: [],
    nameMap: [],
  };
  let token = "";
  tx(db, () => {
    insertSchool(db, dir, "hardware", realNow);
    applyDirectory(dir);
    const state = createInitialState(realNow, {
      empty: true,
      clockOffset: tzOffsetMs(input.timezone, realNow),
      customize: (s) => {
        s.general.schoolName = input.name.trim();
        s.general.timezone = input.timezone;
      },
    });
    saveWorld(db, schoolId, null, { state, sim: createSim(state, "hardware", realNow) }, 0);
    recordAccess(db, schoolId, "school.created", { actor: SERVER_COMMAND, target: input.name.trim(), detail: `School code ${code}` });
    token = createInvitation(db, schoolId, { email: input.adminEmail, role: "admin", details: { name: input.adminName ?? "" } }, null, realNow);
  });
  return { schoolId, inviteToken: token };
}

export interface InvitationInput {
  email: string;
  role: Role;
  details: { name?: string; grade?: number; teacherId?: string; subject?: string; room?: string; floor?: number; title?: string };
}

/** Makes a one-time link. An earlier unused invitation for the same person stops working. `createdBy` is null for the server command line. */
export function createInvitation(db: Db, schoolId: string, input: InvitationInput, createdBy: { userId: string; name: string } | null, realNow = Date.now()): string {
  const token = newToken();
  const replaced = db.prepare("UPDATE invitations SET revoked_at = ? WHERE school_id = ? AND lower(email) = lower(?) AND accepted_at IS NULL AND revoked_at IS NULL").run(realNow, schoolId, input.email);
  db.prepare("INSERT INTO invitations (id, school_id, email, role, details_json, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    newId("inv"),
    schoolId,
    input.email.trim().toLowerCase(),
    input.role,
    JSON.stringify(input.details),
    sha256(token),
    createdBy?.userId ?? null,
    realNow,
    realNow + 7 * 24 * HOUR,
  );
  const role = input.role === "admin" ? "Administrator" : input.role === "teacher" ? "Teacher" : "Student";
  recordAccess(db, schoolId, "invitation.created", { actor: createdBy?.name ?? SERVER_COMMAND, target: input.email.trim().toLowerCase(), detail: replaced.changes ? `${role}. Replaces an earlier invitation.` : role });
  return token;
}

export function setUserPassword(db: Db, userId: string, password: string) {
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), userId);
}

/* ------------------------------------------------------------------ */
/* Per-request unit of work                                            */
/* ------------------------------------------------------------------ */

export function personasFor(session: Session, dir: SchoolDirectory): SchoolDirectory["personas"] {
  if (session.demo) return dir.personas;
  return {
    studentId: session.studentId ?? "",
    teacherId: session.teacherId ?? "",
    admin: { name: session.userName, title: "Administrator", short: session.userName },
  };
}

function needsDemoRefresh(world: World, realNow: number): boolean {
  const s = world.state;
  if (s.version !== STATE_VERSION) return true;
  const schoolNow = realNow + s.clockOffset;
  // The simulated day is over, or nobody has visited for hours.
  const end = lastBell(scheduleForDate(s.settings.schedule, schoolNow).periods);
  if (minuteOfDay(schoolNow) >= end - 5) return true;
  if (schoolNow - s.dayStart > 10 * HOUR) return true;
  return realNow - world.sim.timers.background > 3 * HOUR;
}

export interface UnitContext {
  db: Db;
  session: Session;
  dir: SchoolDirectory;
  world: World;
  realNow: number;
  /** School-clock now. */
  now: number;
}

/**
 * Runs `fn` against the session's school and saves the result.
 * `fn` returns the new world (or the same one for read-only requests).
 *
 * Loading, changing and saving are one transaction that holds the write lock
 * from the start. Two servers can therefore never both load the same copy and
 * overwrite each other's change.
 */
export function withSchool<T = undefined>(db: Db, session: Session, fn?: (ctx: UnitContext) => { world: World; result?: T }): { snapshot: Snapshot; result?: T } {
  return tx(db, () => {
    const live = refreshSession(db, session);
    if (!live) throw new HttpError(401, "Please sign in again.");
    return runWithSchool(db, live, fn);
  });
}

function runWithSchool<T>(db: Db, session: Session, fn?: (ctx: UnitContext) => { world: World; result?: T }): { snapshot: Snapshot; result?: T } {
  const school = getSchool(db, session.schoolId);
  if (!school) throw new HttpError(404, "School not found.");
  if (session.demo && !school.is_demo) throw new HttpError(403, "Demo access cannot open a real school.");
  const realNow = Date.now();
  const dir = loadDirectory(db, school.id);
  applyDirectory(dir, personasFor(session, dir));

  let loaded = loadWorld(db, school.id);
  if (!loaded) throw new HttpError(500, "School records are missing. Run the seed or create-school command.");
  if (school.is_demo && needsDemoRefresh(loaded.world, realNow)) {
    resetDemoSchool(db, school.id, realNow);
    applyDirectory(dir, personasFor(session, dir));
    loaded = loadWorld(db, school.id)!;
  }
  const { rev } = loaded;
  let world = loaded.world;
  const base = world;

  if (!school.is_demo) {
    // Real schools run on real time in their own time zone.
    const offset = tzOffsetMs(world.state.settings.general.timezone || "UTC", realNow);
    const midnight = new Date(realNow + offset).setUTCHours(0, 0, 0, 0);
    const dayStart = midnight + (scheduleForDate(world.state.settings.schedule, midnight).periods[0]?.start ?? 8 * 60) * MIN;
    if (world.state.clockOffset !== offset || world.state.dayStart < midnight) world = { ...world, state: { ...world.state, clockOffset: offset, dayStart } };
  }
  setActiveSchedule(world.state.settings.schedule, world.state.dayStart);
  syncDirectory(world.state.settings.policies, world.state.settings.general.schoolName);

  const user = loadUserState(db, school.id, session.userId);
  world = { ...world, state: withUserState(world.state, session.role, user) };
  world = step(world, realNow);

  let result: T | undefined;
  if (fn) {
    const out = fn({ db, session, dir, world, realNow, now: realNow + world.state.clockOffset });
    world = out.world;
    result = out.result;
    setActiveSchedule(world.state.settings.schedule, world.state.dayStart);
    syncDirectory(world.state.settings.policies, world.state.settings.general.schoolName);
  }

  saveWorld(db, school.id, base, world, rev);
  const nextUser = extractUserState(world.state, session.role);
  if (JSON.stringify(nextUser) !== JSON.stringify(user)) saveUserState(db, school.id, session.userId, nextUser);
  db.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").run(realNow, session.tokenHash);
  if (Math.random() < 0.02) purgeExpired(db, school.id, world.state.settings, realNow + world.state.clockOffset);

  return { snapshot: buildSnapshot(world, session, { ...dir, personas: personasFor(session, dir) }, school, realNow), result };
}

/**
 * Unit of work with no signed-in person (approved hardware reporting counts).
 * Real schools only; nothing here can read or return private records.
 * Call it inside tx(), like ingestHardware does.
 */
export function updateSchoolAsSystem(db: Db, schoolId: string, fn: (world: World, now: number, realNow: number) => World) {
  const school = getSchool(db, schoolId);
  if (!school) throw new HttpError(404, "School not found.");
  const realNow = Date.now();
  const dir = loadDirectory(db, school.id);
  applyDirectory(dir, { studentId: "", teacherId: "" });
  const loaded = loadWorld(db, school.id);
  if (!loaded) throw new HttpError(500, "School records are missing.");
  let world = loaded.world;
  setActiveSchedule(world.state.settings.schedule, world.state.dayStart);
  syncDirectory(world.state.settings.policies, world.state.settings.general.schoolName);
  world = fn(world, realNow + world.state.clockOffset, realNow);
  world = step(world, realNow);
  saveWorld(db, school.id, loaded.world, world, loaded.rev);
}
