/**
 * What one person's browser receives. The server holds the full school; each
 * role gets only what it needs:
 *
 *  - Administrators: the whole school.
 *  - Teachers: all passes (names are needed to supervise the hallway) with
 *    reasons and notes only for their own class, their class's alerts and
 *    exceptions, staff chat, and policy changes from the change history.
 *  - Students: their own passes and exceptions, anonymous counts of other
 *    active passes (needed to show availability and limits, no names or
 *    reasons), announcements for students, and policy notices. No roster,
 *    no alerts, no chat, no change history.
 */
import type { FacilityId, FacilityState, Pass, DemoState, AuditEntry, ZoneState } from "@/lib/types";
import type { SchoolDirectory } from "@/lib/school";
import type { SimMode, World } from "@/lib/engine";
import type { Session } from "./auth";
import type { SchoolRow } from "./repo";
import { secretsReady } from "./secrets";

export interface Snapshot {
  serverNow: number;
  session: {
    userName: string;
    email: string | null;
    role: DemoState["role"];
    schoolId: string;
    schoolCode: string;
    schoolName: string;
    demo: boolean;
    /** Demo schools let the tester switch between the fictional student, teacher and admin. */
    canSwitchRole: boolean;
    expiresAt: number;
    /** Minutes of no activity before the server signs this person out. 0 in demo schools. */
    idleMinutes: number;
    hasPassword: boolean;
    twoStepAvailable: boolean;
  };
  directory: SchoolDirectory;
  state: DemoState;
  sim: { mode: SimMode; lastTick: number; facilities: Record<FacilityId, FacilityState>; walkthrough: Partial<Record<FacilityId, number>> | null; zones?: Record<string, ZoneState> | null };
}

const POLICY_ACTIONS: AuditEntry["action"][] = ["policy.changed", "destination.updated", "destination.status", "schedule.changed", "permissions.changed", "coverage.changed"];

function anonymousPass(p: Pass): Pass {
  return {
    id: p.id,
    studentId: "anonymous",
    teacherId: p.teacherId,
    destinationId: p.destinationId,
    reason: "",
    status: p.status,
    requestedAt: p.requestedAt,
    startedAt: p.startedAt,
    limitMin: p.limitMin,
  };
}

function trimFacility(f: FacilityState, keep: boolean): FacilityState {
  if (!keep) return { ...f, occupancy: 0, history: [], events: [] };
  return { ...f, history: f.history.slice(-31), events: f.events.slice(0, 5) };
}

/** Account IDs in the history are for administrators only. */
const withoutAccount = (e: AuditEntry): AuditEntry => ({ ...e, actorId: undefined });

export function buildSnapshot(world: World, session: Session, dir: SchoolDirectory, school: SchoolRow, realNow: number): Snapshot {
  const s = world.state;
  const role = session.role;
  let state: DemoState = s;
  let directory = dir;
  let facilities = world.sim.facilities;

  if (role === "teacher") {
    const mine = session.teacherId ?? dir.personas.teacherId;
    const myStudents = new Set(dir.students.filter((x) => x.teacherId === mine).map((x) => x.id));
    state = {
      ...s,
      passes: s.passes.map((p) => (p.teacherId === mine ? p : { ...p, reason: "", note: undefined, info: undefined, autoNote: undefined })),
      alerts: s.alerts.filter((a) => a.scope === "class" && a.teacherId === mine),
      exceptions: s.exceptions.filter((e) => myStudents.has(e.studentId)),
      audit: s.audit.filter((e) => POLICY_ACTIONS.includes(e.action) || (e.studentId && myStudents.has(e.studentId))).map(withoutAccount),
      announcements: s.announcements.filter((a) => a.audience !== "students"),
    };
    if (!s.settings.permissions.teacherSeeOccupancy) facilities = mapFacilities(facilities, false);
  } else if (role === "student") {
    const me = session.studentId ?? dir.personas.studentId;
    const self = dir.students.find((x) => x.id === me);
    const mine = (p: Pass) => p.studentId === me;
    state = {
      ...s,
      passes: s.passes.filter((p) => mine(p) || p.status === "active" || p.status === "pending").map((p) => (mine(p) ? p : anonymousPass(p))),
      activity: [],
      alerts: [],
      audit: s.audit.filter((e) => POLICY_ACTIONS.includes(e.action) && !e.studentId).map(withoutAccount),
      announcements: s.announcements.filter((a) => a.audience !== "staff"),
      exceptions: s.exceptions.filter((e) => e.studentId === me),
      coverage: s.coverage.filter((c) => c.teacherId === self?.teacherId),
      chat: [],
      chatReadAt: { teacher: 0, admin: 0 },
    };
    directory = { ...dir, students: self ? [self] : [], nameMap: [] };
    facilities = mapFacilities(facilities, s.settings.permissions.studentSeeOccupancy, true);
  }

  let walkthrough: Snapshot["sim"]["walkthrough"] = null;
  if (role === "admin" && world.sim.runtime) {
    walkthrough = {};
    for (const [id, r] of Object.entries(world.sim.runtime)) walkthrough[id as FacilityId] = Math.max(0, r.trueOccupancy);
  }

  return {
    serverNow: realNow,
    session: {
      userName: session.userName,
      email: session.email,
      role,
      schoolId: school.id,
      schoolCode: school.code,
      schoolName: school.name,
      demo: Boolean(school.is_demo),
      canSwitchRole: session.demo,
      expiresAt: session.expiresAt,
      idleMinutes: session.demo ? 0 : session.idleMinutes,
      hasPassword: session.hasPassword,
      twoStepAvailable: secretsReady(),
    },
    directory: { ...directory, nameMap: [] },
    state,
    // Hallway camera watch areas go to administrators only.
    sim: { mode: world.sim.mode, lastTick: world.sim.lastTick, facilities, walkthrough, zones: role === "admin" ? (world.sim.zones ?? null) : null },
  };
}

function mapFacilities(f: Record<FacilityId, FacilityState>, keep: boolean, trim = false): Record<FacilityId, FacilityState> {
  const out = {} as Record<FacilityId, FacilityState>;
  for (const [id, v] of Object.entries(f)) out[id as FacilityId] = trim || !keep ? trimFacility(v, keep) : v;
  return out;
}
