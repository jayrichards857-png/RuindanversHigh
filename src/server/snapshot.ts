/**
 * What one person's browser receives. The server holds the full school; each
 * role gets only what it needs:
 *
 *  - Administrators: the whole school.
 *  - Teachers: everything about their own class. Of other classes only who is
 *    out right now (names are needed to supervise the hallway), without
 *    reasons or notes. Their class's alerts and exceptions, staff chat, and
 *    policy changes from the change history.
 *  - Hall monitors: who is out right now and where to, for checking passes,
 *    and what became of the reports they sent. No reasons, no notes, no
 *    accommodations, no roster, no history, no chat.
 *  - Students: their own passes and exceptions, anonymous counts of other
 *    active passes (needed to show availability and limits, no names or
 *    reasons), announcements for students, and policy notices. No roster,
 *    no alerts, no chat, no change history. Students and hall monitors also get
 *    only the settings their screens use.
 *  - Nobody: whose a bathroom pass was, once it has been over for 15 minutes
 *    (lib/bathroom-privacy.ts).
 */
import type { FacilityId, FacilityState, Pass, DemoState, AuditEntry, Settings, ZoneState } from "@/lib/types";
import type { SchoolDirectory } from "@/lib/school";
import type { AreaView } from "@/lib/areas";
import { withoutBathroomVisits } from "@/lib/bathroom-privacy";
import { areasNow, type SimMode, type World } from "@/lib/engine";
import { facilityFeed } from "@/lib/live";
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
  sim: { mode: SimMode; facilities: Record<FacilityId, FacilityState>; walkthrough: Partial<Record<FacilityId, number>> | null; zones?: Record<string, ZoneState> | null; areas: AreaView[] };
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

const JUST_ENDED = 15 * 60_000;
/** Out now, or back so recently that a pass check should still explain it. */
const inHallway = (p: Pass, now: number) => p.status === "active" || (p.startedAt !== undefined && p.endedAt !== undefined && now - p.endedAt < JUST_ENDED);
export const monitorSees = inHallway;

/** What staff outside the class may know about a pass. A new field stays hidden until it is added here. */
const hallwayPass = (p: Pass): Pass => ({
  id: p.id,
  studentId: p.studentId,
  teacherId: p.teacherId,
  destinationId: p.destinationId,
  reason: "",
  status: p.status,
  requestedAt: p.requestedAt,
  startedAt: p.startedAt,
  endedAt: p.endedAt,
  limitMin: p.limitMin,
});

/** Sign-in rules and other classes' limits are not a student's or hall monitor's business. */
const publicSettings = (s: Settings, teacherId?: string): Settings => ({
  ...s,
  signIn: undefined,
  setupDone: undefined,
  classLimits: teacherId && s.classLimits[teacherId] !== undefined ? { [teacherId]: s.classLimits[teacherId] } : {},
});

function trimFacility(f: FacilityState, keep: boolean): FacilityState {
  if (!keep) return { ...f, occupancy: 0, history: [], events: [] };
  return { ...f, history: f.history.slice(-31), events: f.events.slice(0, 5) };
}

/** Account IDs in the history are for administrators only. */
const withoutAccount = (e: AuditEntry): AuditEntry => ({ ...e, actorId: undefined });

export function buildSnapshot(world: World, session: Session, dir: SchoolDirectory, school: SchoolRow, realNow: number): Snapshot {
  const role = session.role;
  const schoolNow = realNow + world.state.clockOffset;
  const s = withoutBathroomVisits(world.state, schoolNow, role === "student" ? (session.studentId ?? dir.personas.studentId) : undefined);
  let state: DemoState = s;
  let directory = dir;
  let facilities = world.sim.facilities;
  if (world.sim.mode === "hardware") facilities = Object.fromEntries(Object.entries(facilities).map(([id, f]) => [id, { ...f, feed: facilityFeed(world.sim.live, id, schoolNow) }]));
  // Staff need these in an emergency, whatever their other permissions are.
  const areas = role === "student" ? [] : areasNow(world, schoolNow);

  if (role === "teacher") {
    const mine = session.teacherId ?? dir.personas.teacherId;
    const myPasses = new Set(s.passes.filter((p) => p.teacherId === mine).map((p) => p.id));
    const myStudents = new Set(dir.students.filter((x) => x.teacherId === mine).map((x) => x.id));
    state = {
      ...s,
      passes: s.passes.filter((p) => p.teacherId === mine || inHallway(p, schoolNow)).map((p) => (p.teacherId === mine ? p : hallwayPass(p))),
      activity: s.activity.filter((e) => e.passId && myPasses.has(e.passId)),
      settings: { ...s.settings, signIn: undefined, setupDone: undefined },
      alerts: s.alerts.filter((a) => a.scope === "class" && a.teacherId === mine),
      exceptions: s.exceptions.filter((e) => myStudents.has(e.studentId)),
      audit: s.audit.filter((e) => POLICY_ACTIONS.includes(e.action) || (e.studentId && myStudents.has(e.studentId))).map(withoutAccount),
      announcements: s.announcements.filter((a) => a.audience !== "students"),
    };
    if (!s.settings.permissions.teacherSeeOccupancy) facilities = mapFacilities(facilities, false);
  } else if (role === "monitor") {
    const passes = s.passes.filter((p) => inHallway(p, schoolNow)).map(hallwayPass);
    const out = new Set(passes.map((p) => p.studentId));
    state = {
      ...s,
      passes,
      activity: [],
      // Their own reports, so they can see that someone picked them up. Not the office's notes.
      alerts: s.alerts.filter((a) => a.type === "staff-report" && a.reportedBy === session.userId).map((a) => ({ ...a, resolutionNote: undefined, assignee: undefined, history: a.history.slice(0, 1) })),
      audit: [],
      exceptions: [],
      coverage: [],
      chat: [],
      chatReadAt: { teacher: 0, admin: 0 },
      announcements: s.announcements.filter((a) => a.audience !== "students"),
      settings: publicSettings(s.settings),
    };
    directory = { ...dir, students: dir.students.filter((x) => out.has(x.id)) };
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
      coverage: s.coverage.map((c) => ({ ...c, reason: "" })), // who stands in for whom, not why
      chat: [],
      chatReadAt: { teacher: 0, admin: 0 },
      settings: publicSettings(s.settings, self?.teacherId),
      // That it is on, so they know why passes are paused. Not who, why, or what staff found where.
      secure: s.secure && { since: s.secure.since, drill: s.secure.drill, by: "" },
      checks: undefined,
      hiddenToday: undefined,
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
    sim: { mode: world.sim.mode, facilities, walkthrough, zones: role === "admin" ? (world.sim.zones ?? null) : null, areas },
  };
}

function mapFacilities(f: Record<FacilityId, FacilityState>, keep: boolean, trim = false): Record<FacilityId, FacilityState> {
  const out = {} as Record<FacilityId, FacilityState>;
  for (const [id, v] of Object.entries(f)) out[id as FacilityId] = trim || !keep ? trimFacility(v, keep) : v;
  return out;
}
