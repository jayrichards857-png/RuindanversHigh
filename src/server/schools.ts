/**
 * School lifecycle and the per-request unit of work.
 *
 * withSchool(): for the session's school only, load its records, bring time
 * forward, run the caller's change, save what changed, and return a snapshot
 * for that person's role. All of it is one transaction that holds the
 * school's lock.
 */
import { DEFAULT_AREAS, DEFAULT_BUILDINGS, DEFAULT_FLOORS } from "@/lib/building";
import { demoDirectory, demoSchoolSettings, DEMO_CODES, type DemoCode } from "@/lib/demo-schools";
import { createSim, startCountingDay, step, type World } from "@/lib/engine";
import { applyDirectory, syncDirectory, TEMPLATE_DIRECTORY, type SchoolDirectory } from "@/lib/school";
import { lastBell, minuteOfDay, scheduleForDate, setActiveSchedule } from "@/lib/schedule";
import { STATE_VERSION, createInitialState } from "@/lib/seed";
import type { Role } from "@/lib/types";
import { SERVER_COMMAND, recordAccess, ROLE_NAME } from "./access-log";
import { newId, newToken, refreshSession, sha256, type Session } from "./auth";
import { inSchool, lockSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { addLive } from "./live";
import { clearDemoRecords, currentRev, extractUserState, findSchoolByCode, getSchool, insertSchool, loadDirectory, loadUserState, loadWorld, sameWorld, saveUserState, saveWorld, withUserState, type SchoolRow, type UserState, unchangedView } from "./repo";
import { buildSnapshot, type Snapshot } from "./snapshot";

const MIN = 60_000;
const HOUR = 60 * MIN;

/**
 * The only place that may use a school's names, rooms and rules from the
 * shared lookup tables (applyDirectory). They hold ONE school at a time for
 * the whole server, so `fn` must not wait for anything: while it runs, no
 * other request can run, and the tables cannot change under it.
 *
 * So: load what you need first, compute here, save afterwards.
 */
export function compute<T>(dir: SchoolDirectory, personas: Partial<SchoolDirectory["personas"]>, world: World | null, fn: () => T): T {
  applyDirectory(dir, personas);
  if (world) installRules(world);
  const out = fn();
  if (out instanceof Promise) throw new Error("compute() must not wait for anything: another school's request could run in between");
  return out;
}

function installRules(world: World) {
  setActiveSchedule(world.state.settings.schedule, world.state.dayStart);
  syncDirectory(world.state.settings.policies, world.state.settings.general.schoolName);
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
  { role: "monitor", label: "monitor" },
  { role: "admin", label: "admin" },
];

function freshDemoWorld(dir: SchoolDirectory, code: DemoCode, realNow: number): World {
  return compute(dir, dir.personas, null, () => {
    const state = createInitialState(realNow, { customize: (s) => demoSchoolSettings(code, s) });
    setActiveSchedule(state.settings.schedule, state.dayStart);
    return { state, sim: createSim(state, "simulated", realNow) };
  });
}

function demoName(dir: SchoolDirectory, role: Role): string {
  if (role === "admin") return dir.personas.admin.name;
  if (role === "monitor") return dir.personas.monitor?.name ?? "Hall monitor";
  if (role === "teacher") return dir.teachers.find((t) => t.id === dir.personas.teacherId)!.displayName;
  const s = dir.students.find((x) => x.id === dir.personas.studentId)!;
  return `${s.firstName} ${s.lastName}`;
}

/** One fictional person per role. They have no password: demo schools are opened by code. */
async function addDemoAccounts(t: Tx, id: string, dir: SchoolDirectory, realNow: number) {
  for (const a of DEMO_ACCOUNTS) {
    const userId = `demo_${id}_${a.label}`;
    await t.run("INSERT INTO users (id, school_id, email, name, password_hash, is_demo, created_at) VALUES ($1, $2, NULL, $3, NULL, true, $4) ON CONFLICT DO NOTHING", [userId, id, `${demoName(dir, a.role)} (demo ${a.label})`, realNow]);
    await t.run("INSERT INTO memberships (id, school_id, user_id, role, student_id, teacher_id, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7) ON CONFLICT DO NOTHING", [
      `m_${userId}`,
      id,
      userId,
      a.role,
      a.role === "student" ? dir.personas.studentId : null,
      a.role === "teacher" ? dir.personas.teacherId : null,
      realNow,
    ]);
  }
}

/** Creates any of the three demo schools that do not exist yet. Idempotent. */
export async function seedDemoSchools(db: Db, realNow = Date.now()): Promise<string[]> {
  const created: string[] = [];
  for (const code of DEMO_CODES) {
    const dir = demoDirectory(code);
    const id = dir.school.id;
    if (await findSchoolByCode(db, code)) {
      // Seeded by an earlier version: add the roles that are new since then.
      await inSchool(db, id, (t) => addDemoAccounts(t, id, dir, realNow));
      continue;
    }
    await inSchool(db, id, async (t) => {
      // Servers starting together take turns; the later ones find it done.
      await t.one("SELECT pg_advisory_xact_lock(hashtext($1))", [`seed:${id}`]);
      if (await findSchoolByCode(t, code)) return;
      await insertSchool(t, dir, "simulated", realNow);
      await addDemoAccounts(t, id, dir, realNow);
      await saveWorld(t, id, null, freshDemoWorld(dir, code, realNow), 0);
      created.push(code);
    });
  }
  return created;
}

/** Demo reset: wipes the demo school's records and seeds a fresh simulated day. Demo schools only. */
export async function resetDemoSchool(db: Db | Tx, schoolId: string, realNow = Date.now()) {
  await inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const school = await getSchool(t, schoolId);
    if (!school || !school.is_demo) throw new HttpError(403, "Only demo schools can be reset.");
    const dir = await loadDirectory(t, school);
    // Keep counting up: another server may still remember the old numbers.
    const rev = (await currentRev(t, schoolId)) ?? 0;
    await clearDemoRecords(t, schoolId);
    await saveWorld(t, schoolId, null, freshDemoWorld(dir, school.code as DemoCode, realNow), rev);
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
export async function createRealSchool(db: Db, input: NewSchool, realNow = Date.now()): Promise<{ schoolId: string; inviteToken: string }> {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!/^[A-Z0-9][A-Z0-9-]{2,30}$/.test(code)) throw new HttpError(400, "School code: 3 to 31 letters, numbers or dashes.");
  if (code.startsWith("RPS-DEMO")) throw new HttpError(400, "Codes starting with RPS-DEMO are reserved for demo schools.");
  if (!name) throw new HttpError(400, "The school needs a name.");
  if (await findSchoolByCode(db, code)) throw new HttpError(409, "That school code is already in use.");
  tzOffsetMs(input.timezone); // throws on an invalid time zone
  const schoolId = `sch_${sha256(code + realNow).slice(0, 16)}`;
  const dir: SchoolDirectory = {
    ...(JSON.parse(JSON.stringify(TEMPLATE_DIRECTORY)) as SchoolDirectory),
    school: { id: schoolId, code, name, district: "", districtId: "", enrollment: 0, demo: false, timezone: input.timezone },
    personas: { studentId: "", teacherId: "", admin: { name: "Administrator", title: "Administrator", short: "Administrator" } },
    teachers: [],
    students: [],
    substitutes: [],
    adminStaff: [],
    chatStaff: [],
    // A real school starts with no sensors or cameras: nothing is shown as
    // monitored until approved hardware reports.
    buildings: DEFAULT_BUILDINGS,
    floors: DEFAULT_FLOORS,
    areas: DEFAULT_AREAS,
    doorwaySensors: [],
    sensors: [],
    zones: [],
    nameMap: [],
  };
  const world = compute(dir, dir.personas, null, () => {
    const state = createInitialState(realNow, {
      empty: true,
      clockOffset: tzOffsetMs(input.timezone, realNow),
      customize: (s) => {
        s.general.schoolName = name;
        s.general.timezone = input.timezone;
      },
    });
    return { state, sim: createSim(state, "hardware", realNow) };
  });
  const inviteToken = await inSchool(db, schoolId, async (t) => {
    await insertSchool(t, dir, "hardware", realNow);
    await saveWorld(t, schoolId, null, world, 0);
    await recordAccess(t, "school.created", { actor: SERVER_COMMAND, target: name, detail: `School code ${code}` });
    return createInvitation(t, { email: input.adminEmail, role: "admin", details: { name: input.adminName ?? "" } }, null, realNow);
  });
  return { schoolId, inviteToken };
}

export interface InvitationInput {
  email: string;
  role: Role;
  details: { name?: string; grade?: number; teacherId?: string; subject?: string; room?: string; floor?: number; title?: string };
}

/** Makes a one-time link. An earlier unused invitation for the same person stops working. `createdBy` is null for the server command line. */
export async function createInvitation(t: Tx, input: InvitationInput, createdBy: { userId: string; name: string } | null, realNow = Date.now()): Promise<string> {
  const token = newToken();
  const email = input.email.trim().toLowerCase();
  const replaced = await t.run("UPDATE invitations SET revoked_at = $1 WHERE school_id = $2 AND email = $3 AND accepted_at IS NULL AND revoked_at IS NULL", [realNow, t.schoolId, email]);
  await t.run("INSERT INTO invitations (id, school_id, email, role, details_json, token_hash, created_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    newId("inv"),
    t.schoolId,
    email,
    input.role,
    toJson(input.details),
    sha256(token),
    createdBy?.userId ?? null,
    realNow,
    realNow + 7 * 24 * HOUR,
  ]);
  const role = ROLE_NAME[input.role];
  await recordAccess(t, "invitation.created", { actor: createdBy?.name ?? SERVER_COMMAND, target: email, detail: replaced ? `${role}. Replaces an earlier invitation.` : role });
  return token;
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
    monitor: { name: session.userName },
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
  session: Session;
  dir: SchoolDirectory;
  world: World;
  realNow: number;
  /** School-clock now. */
  now: number;
}
type Change<T> = (ctx: UnitContext) => { world: World; result?: T };

/**
 * Runs `fn` against the session's school and saves the result. `fn` returns
 * the new world (or the same one), and must not wait for anything (compute).
 */
export async function withSchool<T = undefined>(db: Db | Tx, session: Session, fn?: Change<T>): Promise<{ snapshot: Snapshot; result?: T }> {
  return inSchool(db, session.schoolId, async (t) => {
    await lockSchool(t);
    const live = await refreshSession(t, session);
    if (!live) throw new HttpError(401, "Please sign in again.");
    const { school, dir, realNow } = await openSchool(t, live);
    let loaded = await loadWorld(t, school.id);
    if (!loaded) throw new HttpError(500, "School records are missing. Run the seed or create-school command.");
    if (school.is_demo && needsDemoRefresh(loaded.world, realNow)) {
      await resetDemoSchool(t, school.id, realNow);
      loaded = (await loadWorld(t, school.id))!;
    }
    const { rev } = loaded;
    const base = await addLive(t, loaded.world);
    const user = await loadUserState(t, school.id, live.userId);
    const personas = personasFor(live, dir);

    const { world, result, snapshot } = compute(dir, personas, base, () => {
      let world = school.is_demo ? base : onSchoolClock(base, realNow);
      installRules(world);
      world = step({ ...world, state: withUserState(world.state, live.role, user) }, realNow);
      let result: T | undefined;
      if (fn) {
        const out = fn({ session: live, dir, world, realNow, now: realNow + world.state.clockOffset });
        if (out instanceof Promise) throw new Error("A change must not wait for anything (see compute)");
        ({ world, result } = out);
        installRules(world);
      }
      return { world, result, snapshot: buildSnapshot(world, live, { ...dir, personas }, school, realNow) };
    });

    if (school.is_demo || !sameWorld(base, world)) await saveWorld(t, school.id, base, world, rev);
    await saveReadMarks(t, school, live, user, world);
    return { snapshot, result };
  });
}

const STEP_MS = 2000;
const g = globalThis as unknown as { __realpassStepped?: Map<string, number> };
/** When this server last moved each school's clock forward. */
const stepped = (g.__realpassStepped ??= new Map());

/**
 * What a screen gets when it refreshes, which every open screen does every few
 * seconds. Moving the school forward in time (reminders, expired requests)
 * takes the school's turn, so one refresh does that for everyone and the
 * others only read. They still always see the newest saved records: the
 * database's number is compared first.
 */
export async function viewSchool(db: Db, session: Session): Promise<Snapshot> {
  const realNow = Date.now();
  if (realNow - (stepped.get(session.schoolId) ?? 0) < STEP_MS) {
    const view = await inSchool(db, session.schoolId, (t) => unchangedView(t, session.schoolId, session.userId));
    if (view && !(session.demo && !view.school.is_demo)) {
      const { world, dir, school, user } = view;
      const personas = personasFor(session, dir);
      return compute(dir, personas, world, () => buildSnapshot({ ...world, state: withUserState(world.state, session.role, user) }, session, { ...dir, personas }, school, realNow));
    }
  }
  stepped.set(session.schoolId, realNow);
  return (await withSchool(db, session)).snapshot;
}

/** The session's school, checked. */
async function openSchool(t: Tx, session: Session): Promise<{ school: SchoolRow; dir: SchoolDirectory; realNow: number }> {
  const school = await getSchool(t, session.schoolId);
  if (!school) throw new HttpError(404, "School not found.");
  if (session.demo && !school.is_demo) throw new HttpError(403, "Demo access cannot open a real school.");
  return { school, dir: await loadDirectory(t, school), realNow: Date.now() };
}

/** Real schools run on real time in their own time zone. */
export function onSchoolClock(world: World, realNow: number): World {
  const s = world.state;
  const offset = tzOffsetMs(s.settings.general.timezone || "UTC", realNow);
  const midnight = new Date(realNow + offset).setUTCHours(0, 0, 0, 0);
  if (s.clockOffset === offset && s.dayStart >= midnight) return world;
  const dayStart = midnight + (scheduleForDate(s.settings.schedule, midnight).periods[0]?.start ?? 8 * 60) * MIN;
  return { ...world, state: { ...s, clockOffset: offset, dayStart } };
}

async function saveReadMarks(t: Tx, school: SchoolRow, session: Session, before: UserState, world: World) {
  const after = extractUserState(world.state, session.role);
  if (JSON.stringify(after) !== JSON.stringify(before)) await saveUserState(t, school.id, session.userId, after);
}

/**
 * Unit of work with no signed-in person (approved hardware reporting counts).
 * Real schools only; nothing here can read or return private records.
 */
export async function updateSchoolAsSystem(t: Tx, fn: (world: World, now: number, realNow: number) => World = (w) => w) {
  await lockSchool(t);
  const school = await getSchool(t, t.schoolId!);
  if (!school) throw new HttpError(404, "School not found.");
  const realNow = Date.now();
  const dir = await loadDirectory(t, school);
  const loaded = await loadWorld(t, school.id);
  if (!loaded) throw new HttpError(500, "School records are missing.");
  const live = await addLive(t, loaded.world);
  const world = compute(dir, { studentId: "", teacherId: "" }, live, () => {
    const base = onSchoolClock(live, realNow);
    installRules(base);
    const now = realNow + base.state.clockOffset;
    // The counts belong to a day. Start today's before anything is added.
    return step(fn(startCountingDay(base, now), now, realNow), realNow);
  });
  if (!sameWorld(loaded.world, world)) await saveWorld(t, school.id, loaded.world, world, loaded.rev);
}
