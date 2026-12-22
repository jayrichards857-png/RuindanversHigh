import { mulberry32, pick, skewed } from "./random";
import { CLASS_PERIODS, DEFAULT_SCHEDULE_SETTINGS, DEMO_START_MINUTE, FIRST_BELL } from "./schedule";
import {
  DEFAULT_CAPACITY,
  DEFAULT_POLICIES,
  DESTINATIONS,
  HALLWAY_SENSORS,
  PERSONA,
  REASONS,
  SCHOOL,
  STUDENTS,
  bathroomsFor,
  getDestination,
  getStudent,
  getTeacher,
  localize,
  studentName,
} from "./school";
import type { ActivityEvent, Announcement, AuditEntry, ChatMessage, DemoState, OpsAlert, Pass, Settings, StudentException } from "./types";

export const STATE_VERSION = 8;

const MIN = 60_000;

export const DEFAULT_SETTINGS: Settings = {
  autoDecideSeconds: 30,
  pendingExpiryMinutes: 5,
  backgroundActivity: true,
  cameraFeedRunning: true,
  simulationPaused: false,
  aiAlerts: true,
  lingerMinutes: 5,
  autoApproval: { enabled: true, whenFull: "teacher", whenSensorUnreliable: "teacher", minAccuracy: "medium", staffCanApproveFull: true },
  classPassLimit: 3,
  classLimits: {},
  maxSchoolwidePasses: 30,
  busyThresholdPct: 60,
  congestedThresholdPct: 85,
  facilityCapacity: { ...DEFAULT_CAPACITY },
  policies: JSON.parse(JSON.stringify(DEFAULT_POLICIES)),
  escalation: { reminderBeforeMin: 3, overdueGraceMin: 0, unresolvedAfterMin: 7, returnConfirmMin: 5 },
  periodRules: {
    first: { mode: "standard", noPassFirstMin: 10, noPassLastMin: 0, classLimit: null },
    morning: { mode: "standard", noPassFirstMin: 5, noPassLastMin: 0, classLimit: null },
    lunch: { mode: "auto-approve", noPassFirstMin: 0, noPassLastMin: 0, classLimit: null },
    afternoon: { mode: "standard", noPassFirstMin: 5, noPassLastMin: 0, classLimit: null },
    passing: { mode: "standard", noPassFirstMin: 0, noPassLastMin: 0, classLimit: null },
    dismissal: { mode: "urgent-only", noPassFirstMin: 0, noPassLastMin: 0, classLimit: null },
  },
  gradeRules: {
    "9": { dailyLimit: 5, extraMinutes: 0, approval: "inherit" },
    "10": { dailyLimit: 6, extraMinutes: 0, approval: "inherit" },
    "11": { dailyLimit: null, extraMinutes: 0, approval: "inherit" },
    "12": { dailyLimit: null, extraMinutes: 2, approval: "inherit" },
  },
  schedule: JSON.parse(JSON.stringify(DEFAULT_SCHEDULE_SETTINGS)),
  general: { schoolName: SCHOOL.name, timezone: "America/Chicago", operatingStart: 7 * 60 + 30, operatingEnd: 15 * 60 + 30, academicYear: "2026–27" },
  permissions: {
    teacherSetClassLimit: true,
    teacherGrantExtensions: true,
    teacherEndPasses: true,
    teacherSeeOccupancy: true,
    substituteApprove: true,
    substituteViewHistory: false,
    studentSelfReturn: true,
    studentSeeOccupancy: true,
  },
  privacy: { passRecordRetentionDays: 365, anonymousEventRetentionHours: 24, auditRetentionYears: 7, studentOccupancyDetail: "percent" },
};

/** The simulated school day: today if it is a weekday, otherwise the previous Friday. */
export function schoolDayStart(realNow: number): Date {
  const d = new Date(realNow);
  d.setUTCHours(0, 0, 0, 0);
  const dow = d.getUTCDay();
  if (dow === 6) d.setUTCDate(d.getUTCDate() - 1);
  if (dow === 0) d.setUTCDate(d.getUTCDate() - 2);
  return d;
}

/** Previous school days (Mon–Fri) before the given midnight. */
export function previousSchoolDays(midnight: Date, count: number): Date[] {
  const out: Date[] = [];
  const d = new Date(midnight);
  while (out.length < count) {
    d.setUTCDate(d.getUTCDate() - 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(new Date(d));
  }
  return out;
}

interface SeedPass {
  student: string;
  dest: string;
  reason?: string;
  status: Pass["status"];
  /** minutes before "now" the request was made */
  ago: number;
  /** minutes the pass lasted (for returned) or has run (for active) */
  dur?: number;
  planned?: number;
  verified?: boolean;
  autoIn?: number; // seconds until a simulated decision
  denial?: string;
}

export interface SeedOptions {
  /** School-specific rules applied on top of the defaults (demo schools differ). */
  customize?: (s: Settings) => void;
  /** Real schools start empty: no seeded passes, alerts, chat or history. */
  empty?: boolean;
  /** Real schools run on real time: offset that turns UTC into the school's wall clock. */
  clockOffset?: number;
}

export function createInitialState(realNow = Date.now(), opts: SeedOptions = {}): DemoState {
  if (opts.empty) return emptyState(realNow, opts);
  const state = seededState(realNow);
  opts.customize?.(state.settings);
  // Scripted seed text uses the template's names; rewrite them for this school.
  return JSON.parse(localize(JSON.stringify(state))) as DemoState;
}

/** A real school's first day: settings only, no simulated people or records. */
function emptyState(realNow: number, opts: SeedOptions): DemoState {
  const clockOffset = opts.clockOffset ?? 0;
  const schoolNow = realNow + clockOffset;
  const midnight = new Date(schoolNow);
  midnight.setUTCHours(0, 0, 0, 0);
  const settings: Settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings.general.schoolName = SCHOOL.name;
  settings.backgroundActivity = false;
  settings.aiAlerts = false;
  settings.cameraFeedRunning = false;
  settings.autoDecideSeconds = 0;
  opts.customize?.(settings);
  return {
    version: STATE_VERSION,
    schoolId: SCHOOL.id,
    sessionId: `live-${SCHOOL.id}`,
    sessionStart: schoolNow,
    visited: [],
    role: "admin",
    clockOffset,
    dayStart: midnight.getTime() + FIRST_BELL * MIN,
    passes: [],
    activity: [],
    settings,
    alerts: [],
    audit: [],
    announcements: [],
    exceptions: [],
    coverage: [],
    notifRead: { student: [], teacher: [], monitor: [], admin: [] },
    chat: [],
    chatReadAt: { teacher: schoolNow, admin: schoolNow },
    seq: 1,
  };
}

function seededState(realNow: number): DemoState {
  const midnight = schoolDayStart(realNow);
  const dayStart = midnight.getTime() + FIRST_BELL * MIN;
  const schoolNow = midnight.getTime() + DEMO_START_MINUTE * MIN;
  const clockOffset = schoolNow - realNow;

  const passes: Pass[] = [];
  let seq = 1;
  const nextId = () => `P-${String(1000 + seq++)}`;

  const teacherOf = (studentId: string) => getStudent(studentId).teacherId;

  const add = (p: SeedPass, base: number) => {
    const dest = getDestination(p.dest);
    const requestedAt = base - p.ago * MIN;
    const pass: Pass = {
      id: nextId(),
      studentId: p.student,
      teacherId: teacherOf(p.student),
      destinationId: dest.id,
      reason: p.reason ?? REASONS[dest.kind][0],
      status: p.status,
      requestedAt,
    };
    if (p.status === "active" || p.status === "returned") {
      pass.decidedAt = requestedAt + 0.4 * MIN;
      pass.decidedBy = "teacher";
      pass.decidedByName = getTeacher(pass.teacherId).displayName;
      pass.startedAt = pass.decidedAt;
      pass.plannedMinutes = p.planned;
    }
    if (p.status === "returned") {
      pass.endedAt = pass.startedAt! + (p.dur ?? 5) * MIN;
      pass.endedBy = "student";
      pass.returnVerified = p.verified ?? true;
      if (pass.returnVerified) pass.confirmedAt = pass.endedAt;
    }
    if (p.status === "denied") {
      pass.decidedAt = requestedAt + 0.6 * MIN;
      pass.decidedBy = "teacher";
      pass.decidedByName = getTeacher(pass.teacherId).displayName;
      pass.denialReason = p.denial;
    }
    if (p.status === "expired") {
      pass.decidedAt = requestedAt + DEFAULT_SETTINGS.pendingExpiryMinutes * MIN;
      pass.decidedBy = "system";
    }
    if (p.status === "pending" && p.autoIn !== undefined) {
      pass.autoDecideAt = base + p.autoIn * 1000;
    }
    passes.push(pass);
  };

  // --- Jordan's history on earlier days (so "My passes" has depth) ---------
  const [yesterday, twoDays, threeDays] = previousSchoolDays(midnight, 3).map((d) => d.getTime());
  add({ student: PERSONA.studentId, dest: "b3-neutral", status: "returned", ago: 0, dur: 4.5 }, yesterday + (13 * 60 + 22) * MIN);
  add({ student: PERSONA.studentId, dest: "office", reason: "Attendance question", status: "denied", ago: 0, denial: "Please wait until after the lesson" }, twoDays + (9 * 60 + 58) * MIN);
  add({ student: PERSONA.studentId, dest: "b3-neutral", status: "expired", ago: 0 }, threeDays + (12 * 60 + 41) * MIN);
  add({ student: PERSONA.studentId, dest: "library", reason: "Print materials", status: "returned", ago: 0, dur: 11 }, threeDays + (8 * 60 + 15) * MIN);

  // --- Earlier today: a spread of completed passes across the building ------
  const rng = mulberry32(Math.floor(midnight.getTime() / 86_400_000));
  add({ student: PERSONA.studentId, dest: "library", reason: "Check out or return a book", status: "returned", ago: (schoolNow - (midnight.getTime() + (8 * 60 + 6) * MIN)) / MIN, dur: 9 }, schoolNow);
  const others = STUDENTS.filter((s) => s.id !== PERSONA.studentId);
  const minutesSoFar = DEMO_START_MINUTE - FIRST_BELL - 25;
  for (let i = 0; i < 34; i++) {
    const student = pick(rng, others);
    const dest = rng() < 0.62 ? pick(rng, bathroomsFor(student.id)) : pick(rng, ["nurse", "office", "library", "library"]);
    const kind = getDestination(dest).kind;
    const typical = kind === "bathroom" ? 5 : kind === "nurse" ? 14 : kind === "office" ? 7 : 16;
    add(
      {
        student: student.id,
        dest,
        reason: pick(rng, REASONS[kind]),
        status: "returned",
        ago: 25 + rng() * minutesSoFar,
        dur: Math.max(1.5, skewed(rng, typical, 0.35)),
      },
      schoolNow,
    );
  }
  add({ student: "s-noah", dest: "b2-boys", status: "returned", ago: 17, dur: 5 }, schoolNow);
  // Period 3 has seen extra demand for the second-floor girls' bathroom.
  add({ student: "s-emma", dest: "b2-girls", status: "returned", ago: 16, dur: 5 }, schoolNow);
  add({ student: "s-ruby", dest: "b2-girls", status: "returned", ago: 12, dur: 4.5 }, schoolNow);
  add({ student: "s-chloe", dest: "b2-girls", status: "returned", ago: 9.5, dur: 4 }, schoolNow);
  add({ student: "s-grace", dest: "b2-girls", status: "returned", ago: 15, dur: 5 }, schoolNow);

  // --- Right now: Mr. Okafor's class (the teacher persona) -------------------
  add({ student: "s-maya", dest: "b2-girls", status: "active", ago: 3.2, planned: 6.5 }, schoolNow);
  add({ student: "s-sofia", dest: "b2-girls", status: "returned", ago: 13, dur: 5.5, verified: false }, schoolNow);
  add({ student: "s-elijah", dest: "library", reason: "Print materials", status: "pending", ago: 1.1 }, schoolNow);
  add({ student: "s-grace", dest: "nurse", reason: "Not feeling well", status: "pending", ago: 0.5 }, schoolNow);

  // --- Right now: other classes -----------------------------------------
  add({ student: "s-ava", dest: "b1-girls", status: "active", ago: 2.4, planned: 5 }, schoolNow);
  add({ student: "s-lucas", dest: "nurse", reason: "Not feeling well", status: "active", ago: 9.5, planned: 18 }, schoolNow);
  add({ student: "s-owen", dest: "b3-boys", status: "active", ago: 12.6, planned: 15.5 }, schoolNow);
  add({ student: "s-nora", dest: "office", reason: "Called to the office", status: "active", ago: 4.3, planned: 8 }, schoolNow);
  add({ student: "s-benjamin", dest: "b2-boys", status: "active", ago: 5.1, planned: 7 }, schoolNow);
  add({ student: "s-hazel", dest: "library", reason: "Research for classwork", status: "active", ago: 11.2, planned: 22 }, schoolNow);
  add({ student: "s-miles", dest: "b1-boys", status: "active", ago: 1.3, planned: 5.5 }, schoolNow);
  add({ student: "s-felix", dest: "b3-boys", status: "active", ago: 6.4, planned: 9.5 }, schoolNow);
  add({ student: "s-aaliyah", dest: "b2-girls", status: "active", ago: 2.1, planned: 6 }, schoolNow);
  add({ student: "s-isaac", dest: "b2-boys", status: "pending", ago: 0.7, autoIn: 25 }, schoolNow);
  add({ student: "s-leo", dest: "office", reason: "Drop off or pick up an item", status: "pending", ago: 1.4, autoIn: 40 }, schoolNow);
  add({ student: "s-zoe", dest: "b1-girls", status: "returned", ago: 9, dur: 6, verified: false }, schoolNow);

  // Background-simulated students should behave consistently.
  for (const p of passes) {
    if (p.status === "pending" && p.studentId !== PERSONA.studentId && p.teacherId !== PERSONA.teacherId) {
      p.simOutcome = "approve";
    }
  }

  const activity = buildActivity(passes, schoolNow);
  const DAY = 24 * 60 * MIN;
  const at = (dayMs: number, h: number, m: number) => dayMs + (h * 60 + m) * MIN;
  const today = midnight.getTime();

  /* --- Individual exceptions (fictional records) --------------------------- */
  const marsh = PERSONA.admin.name;
  const exceptions: StudentException[] = [
    {
      id: "EX-seed-1",
      studentId: "s-amara",
      kind: "accommodation",
      extraMinutes: 5,
      reason: "Health plan on file — unrestricted restroom and nurse access (fictional demo record)",
      authorizedBy: marsh,
      effectiveFrom: today - 30 * DAY,
      expiresAt: today + 180 * DAY,
      reviewAt: today + 42 * DAY,
      createdAt: today - 30 * DAY,
      history: [{ at: today - 30 * DAY, by: marsh, action: "Created", note: "Reviewed with the school nurse and family" }],
    },
    {
      id: "EX-seed-2",
      studentId: "s-hazel",
      kind: "extended-time",
      extraMinutes: 5,
      reason: "Independent research project in the library",
      authorizedBy: "Mr. Robert Hale",
      effectiveFrom: today - 6 * DAY,
      expiresAt: today + 21 * DAY,
      reviewAt: today + 7 * DAY,
      createdAt: today - 6 * DAY,
      history: [{ at: today - 6 * DAY, by: "Mr. Robert Hale", action: "Created" }],
    },
    {
      id: "EX-seed-3",
      studentId: "s-jackson",
      kind: "daily-limit",
      dailyLimit: 3,
      reason: "Attendance support plan agreed with the family",
      authorizedBy: marsh,
      effectiveFrom: today - 9 * DAY,
      expiresAt: today + 19 * DAY,
      reviewAt: today + 5 * DAY,
      createdAt: today - 9 * DAY,
      history: [{ at: today - 9 * DAY, by: marsh, action: "Created", note: "Urgent requests and the nurse remain available at all times" }],
    },
    {
      id: "EX-seed-4",
      studentId: "s-luna",
      kind: "auto-approve",
      reason: "Temporary mobility support after an injury",
      authorizedBy: marsh,
      effectiveFrom: today - 40 * DAY,
      expiresAt: today - 10 * DAY,
      createdAt: today - 40 * DAY,
      history: [{ at: today - 40 * DAY, by: marsh, action: "Created" }],
    },
    {
      id: "EX-seed-5",
      studentId: "s-theo",
      kind: "limit-exempt",
      reason: "Peer tutoring schedule",
      authorizedBy: "Mr. Robert Hale",
      effectiveFrom: today - 20 * DAY,
      createdAt: today - 20 * DAY,
      revokedAt: today - 5 * DAY,
      revokedBy: marsh,
      history: [
        { at: today - 20 * DAY, by: "Mr. Robert Hale", action: "Created" },
        { at: today - 5 * DAY, by: marsh, action: "Revoked", note: "Tutoring moved to lunch" },
      ],
    },
  ];

  /* --- Announcements ------------------------------------------------------- */
  const [d1, d2, d3] = previousSchoolDays(midnight, 3).map((d) => d.getTime());
  const announcements: Announcement[] = [
    {
      id: "AN-seed-1",
      title: "Second-floor girls' bathroom is busy this period",
      body: "The first- and third-floor girls' bathrooms have shorter waits right now. Please use them when you can.",
      audience: "everyone",
      severity: "info",
      destinationId: "b2-girls",
      createdAt: schoolNow - 12 * MIN,
      expiresAt: schoolNow + 50 * MIN,
      createdBy: marsh,
    },
    {
      id: "AN-seed-2",
      title: "Library closes at 2:15 PM today",
      body: "The media center closes early for testing setup. Plan library passes before Period 7.",
      audience: "everyone",
      severity: "warning",
      destinationId: "library",
      createdAt: at(today, 7, 42),
      expiresAt: at(today, 15, 0),
      createdBy: "Ms. Carmen Ruiz",
    },
    {
      id: "AN-seed-3",
      title: "Third-floor boys' bathroom closed for plumbing repair",
      body: "Please use the first- or second-floor boys' bathrooms until the repair is complete.",
      audience: "everyone",
      severity: "warning",
      destinationId: "b3-boys",
      createdAt: at(d1, 9, 8),
      expiresAt: at(d1, 13, 0),
      createdBy: marsh,
    },
    {
      id: "AN-seed-4",
      title: "Fire drill at 1:30 PM — urgent passes only",
      body: "Routine passes pause from 1:30 to 1:45 PM during the scheduled drill.",
      audience: "everyone",
      severity: "critical",
      createdAt: at(d2, 12, 55),
      expiresAt: at(d2, 13, 45),
      createdBy: "Ms. Carmen Ruiz",
      withdrawnAt: at(d2, 13, 50),
      withdrawnBy: "Ms. Carmen Ruiz",
    },
  ];

  /* --- Audit history --------------------------------------------------------- */
  const auditRows: Omit<AuditEntry, "id">[] = [
    { at: at(d3, 15, 20), actor: marsh, actorRole: "Administrator", action: "policy.changed", target: "Escalation thresholds", prev: "Unresolved 10 min past limit", next: "Unresolved 7 min past limit", reason: "Aligned with the safety committee recommendation" },
    { at: at(d3, 15, 24), actor: marsh, actorRole: "Administrator", action: "policy.changed", target: "Grade 10 policy", prev: "No daily limit", next: "6 routine passes per day", reason: "Pilot for the spring semester" },
    { at: at(d2, 12, 55), actor: "Ms. Carmen Ruiz", actorRole: "Administrator", action: "announcement.published", target: "Fire drill at 1:30 PM — urgent passes only", next: "Visible to everyone until expiry" },
    { at: at(d2, 13, 50), actor: "Ms. Carmen Ruiz", actorRole: "Administrator", action: "announcement.withdrawn", target: "Fire drill at 1:30 PM — urgent passes only", prev: "Published", next: "Withdrawn" },
    { at: at(d1, 9, 8), actor: marsh, actorRole: "Administrator", action: "destination.status", target: "Third-floor boys' bathroom", destinationId: "b3-boys", prev: "Available", next: "Closed", reason: "Plumbing repair" },
    { at: at(d1, 10, 30), actor: marsh, actorRole: "Administrator", action: "coverage.changed", target: "Room 302 · Mr. Brooks's class", prev: "Mr. Brooks", next: "Mr. Whitaker (substitute)", reason: "Professional development" },
    { at: at(d1, 11, 15), actor: marsh, actorRole: "Administrator", action: "occupancy.corrected", target: "Second-floor girls' bathroom", destinationId: "b2-girls", prev: "6 estimated", next: "4 observed", reason: "Hall monitor walkthrough" },
    { at: at(d1, 12, 55), actor: marsh, actorRole: "Administrator", action: "destination.status", target: "Third-floor boys' bathroom", destinationId: "b3-boys", prev: "Closed", next: "Available", reason: "Repair completed" },
    { at: at(d1, 14, 59), actor: marsh, actorRole: "Administrator", action: "coverage.changed", target: "Room 302 · Mr. Brooks's class", prev: "Mr. Whitaker (substitute)", next: "Mr. Brooks", reason: "Coverage ended" },
    { at: at(today, 7, 42), actor: "Ms. Carmen Ruiz", actorRole: "Administrator", action: "announcement.published", target: "Library closes at 2:15 PM today", destinationId: "library", next: "Visible to everyone until expiry" },
    { at: at(today, 8, 30), actor: marsh, actorRole: "Administrator", action: "destination.updated", target: "Library", destinationId: "library", prev: "max 8", next: "max 10", reason: "Testing-week demand" },
    { at: schoolNow - 12 * MIN, actor: marsh, actorRole: "Administrator", action: "announcement.published", target: "Second-floor girls' bathroom is busy this period", destinationId: "b2-girls", next: "Visible to everyone until expiry" },
    { at: today - 30 * DAY, actor: marsh, actorRole: "Administrator", action: "exception.created", target: "Amara Nwosu · accommodation", studentId: "s-amara", next: "accommodation", reason: "Health plan on file" },
    { at: today - 5 * DAY, actor: marsh, actorRole: "Administrator", action: "exception.revoked", target: "Theo Laurent · limit-exempt", studentId: "s-theo", prev: "Active", next: "Revoked", reason: "Tutoring moved to lunch" },
  ];
  for (const p of passes) {
    if (!p.decidedAt || p.decidedAt > schoolNow || p.decidedBy !== "teacher" || p.requestedAt < today) continue;
    // The same as the reducer writes: for a bathroom only the pass number.
    const about = getDestination(p.destinationId).kind === "bathroom" ? { target: `Pass ${p.id} · Bathroom` } : { target: `Pass ${p.id} · ${studentName(p.studentId)} · ${getDestination(p.destinationId).name}`, studentId: p.studentId, destinationId: p.destinationId };
    auditRows.push(
      p.status === "denied"
        ? { at: p.decidedAt, actor: p.decidedByName ?? "Teacher", actorRole: "Teacher", action: "pass.denied", ...about, reason: p.denialReason }
        : { at: p.decidedAt, actor: p.decidedByName ?? "Teacher", actorRole: "Teacher", action: "pass.approved", ...about, next: "Active" },
    );
  }
  const audit: AuditEntry[] = auditRows.sort((a, b) => b.at - a.at).map((r, i) => ({ ...r, id: `AU-seed-${i}` }));

  /* --- Teacher Chat history (fictional) ------------------------------------- */
  const chatRows: Omit<ChatMessage, "id">[] = [
    { at: at(today, 7, 48), author: "Dr. Marsh", authorRole: "Assistant Principal", text: "Good morning, everyone. Quick reminder that the library closes at 2:15 today for testing setup." },
    { at: at(today, 8, 31), author: "Mrs. Molina", authorRole: "Spanish II", text: "Does anyone on the second floor have a spare HDMI cable?" },
    { at: at(today, 8, 33), author: "Mr. Tran", authorRole: "Physics", text: "I have one in 318. Sending a student over with it now." },
    { at: at(today, 8, 34), author: "Mrs. Molina", authorRole: "Spanish II", text: "Thank you!" },
    { at: at(today, 9, 39), author: "Dr. Marsh", authorRole: "Assistant Principal", text: "Reminder: Period 3 starts in five minutes. Please be at your doors during passing time." },
    { at: schoolNow - 9 * MIN, author: "Mr. Okafor", authorRole: "Biology", text: "Second-floor bathroom is getting crowded. Can someone check the hallway?" },
    { at: schoolNow - 8 * MIN, author: "Ms. Davis", authorRole: "World History", text: "I'll take a look." },
    { at: schoolNow - 5 * MIN, author: "Ms. Davis", authorRole: "World History", text: "Checked the 2F hallway. It's busy but moving. I'll walk by again after the bell." },
  ];
  const chat: ChatMessage[] = chatRows.map((m, i) => ({ ...m, id: `CH-seed-${i}`, simulated: true }));

  /* --- One simulated AI alert already waiting (anonymous hallway counts) --- */
  const aiAt = schoolNow - 4 * MIN;
  const zone = HALLWAY_SENSORS[0];
  const alerts: OpsAlert[] = [
    {
      id: "AL-seed-1",
      key: `hallway:${zone.id}`,
      type: "hallway-activity",
      severity: "warning",
      scope: "admin",
      source: "anonymous-sensors",
      sensorId: zone.id,
      title: "Unusual hallway traffic",
      detail: `Observed traffic does not match expected pass activity near the ${zone.area} during Period 3.`,
      why: `Anonymous counts at the ${zone.area} are about 3× what is typical for mid-period. Sensors count people passing; they do not identify anyone or link to passes.`,
      createdAt: aiAt,
      updatedAt: aiAt,
      status: "open",
      history: [{ at: aiAt, by: "RealPass AI (simulated)", action: "Detected from anonymous hallway counts" }],
    },
  ];

  return {
    version: STATE_VERSION,
    schoolId: SCHOOL.id,
    sessionId: `demo-${SCHOOL.id}-${realNow}`,
    sessionStart: schoolNow,
    visited: [],
    role: "student",
    clockOffset,
    dayStart,
    passes,
    activity,
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    alerts,
    audit,
    announcements,
    exceptions,
    coverage: [],
    notifRead: { student: [], teacher: [], monitor: [], admin: [] },
    chat,
    chatReadAt: { teacher: schoolNow - 6 * MIN, admin: schoolNow - 6 * MIN },
    seq,
  };
}

/** Reconstruct an activity feed for today's seeded passes. */
function buildActivity(passes: Pass[], now: number): ActivityEvent[] {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const events: ActivityEvent[] = [];
  let n = 0;
  const push = (e: Omit<ActivityEvent, "id">) => events.push({ ...e, id: `A-seed-${n++}` });
  for (const p of passes) {
    if (p.requestedAt < today.getTime()) continue;
    const who = studentName(p.studentId);
    const where = getDestination(p.destinationId).name;
    push({ at: p.requestedAt, kind: "requested", passId: p.id, text: `${who} requested a pass to ${where}` });
    if (p.startedAt && p.startedAt <= now) {
      push({ at: p.startedAt, kind: "approved", passId: p.id, text: `${who}'s pass to ${where} was approved` });
    }
    if (p.endedAt && p.endedAt <= now) {
      push({
        at: p.endedAt,
        kind: "returned",
        passId: p.id,
        text: p.returnVerified ? `${who} returned from ${where}` : `${who} checked back in from ${where} — awaiting teacher confirmation`,
      });
    }
  }
  return events.filter((e) => e.at <= now).sort((a, b) => b.at - a.at).slice(0, 80);
}

export const PERIOD_IDS = CLASS_PERIODS.map((p) => p.id);
export { DESTINATIONS };
