import { mulberry32, pick, skewed } from "./random";
import { CLASS_PERIODS, DEMO_START_MINUTE, FIRST_BELL } from "./schedule";
import {
  DEFAULT_CAPACITY,
  DEFAULT_POLICIES,
  DESTINATIONS,
  PERSONA,
  REASONS,
  STUDENTS,
  getDestination,
  getStudent,
  studentName,
} from "./school";
import type { ActivityEvent, DemoState, Pass, Settings } from "./types";

export const STATE_VERSION = 3;

const MIN = 60_000;

export const DEFAULT_SETTINGS: Settings = {
  autoDecideSeconds: 30,
  pendingExpiryMinutes: 5,
  backgroundActivity: true,
  cameraFeedRunning: true,
  classPassLimit: 3,
  busyThresholdPct: 60,
  congestedThresholdPct: 85,
  facilityCapacity: { ...DEFAULT_CAPACITY },
  policies: JSON.parse(JSON.stringify(DEFAULT_POLICIES)),
};

/** The simulated school day: today if it is a weekday, otherwise the previous Friday. */
export function schoolDayStart(realNow: number): Date {
  const d = new Date(realNow);
  d.setHours(0, 0, 0, 0);
  const dow = d.getDay();
  if (dow === 6) d.setDate(d.getDate() - 1);
  if (dow === 0) d.setDate(d.getDate() - 2);
  return d;
}

/** Previous school days (Mon–Fri) before the given midnight. */
export function previousSchoolDays(midnight: Date, count: number): Date[] {
  const out: Date[] = [];
  const d = new Date(midnight);
  while (out.length < count) {
    d.setDate(d.getDate() - 1);
    const dow = d.getDay();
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

export function createInitialState(realNow = Date.now()): DemoState {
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
      pass.startedAt = pass.decidedAt;
      pass.plannedMinutes = p.planned;
    }
    if (p.status === "returned") {
      pass.endedAt = pass.startedAt! + (p.dur ?? 5) * MIN;
      pass.endedBy = "student";
      pass.returnVerified = p.verified ?? true;
    }
    if (p.status === "denied") {
      pass.decidedAt = requestedAt + 0.6 * MIN;
      pass.decidedBy = "teacher";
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
  add({ student: PERSONA.studentId, dest: "bath-3", status: "returned", ago: 0, dur: 4.5 }, yesterday + (13 * 60 + 22) * MIN);
  add({ student: PERSONA.studentId, dest: "office", reason: "Attendance question", status: "denied", ago: 0, denial: "Please wait until after the lesson" }, twoDays + (9 * 60 + 58) * MIN);
  add({ student: PERSONA.studentId, dest: "bath-2", status: "expired", ago: 0 }, threeDays + (12 * 60 + 41) * MIN);
  add({ student: PERSONA.studentId, dest: "library", reason: "Print materials", status: "returned", ago: 0, dur: 11 }, threeDays + (8 * 60 + 15) * MIN);

  // --- Earlier today: a spread of completed passes across the building ------
  const rng = mulberry32(Math.floor(midnight.getTime() / 86_400_000));
  add({ student: PERSONA.studentId, dest: "library", reason: "Check out or return a book", status: "returned", ago: (schoolNow - (midnight.getTime() + (8 * 60 + 6) * MIN)) / MIN, dur: 9 }, schoolNow);
  const others = STUDENTS.filter((s) => s.id !== PERSONA.studentId);
  const weights = ["bath-1", "bath-1", "bath-2", "bath-2", "bath-3", "bath-3", "nurse", "office", "library"];
  const minutesSoFar = DEMO_START_MINUTE - FIRST_BELL - 25;
  for (let i = 0; i < 34; i++) {
    const dest = pick(rng, weights);
    const kind = getDestination(dest).kind;
    const typical = kind === "bathroom" ? 5 : kind === "nurse" ? 14 : kind === "office" ? 7 : 16;
    add(
      {
        student: pick(rng, others).id,
        dest,
        reason: pick(rng, REASONS[kind]),
        status: "returned",
        ago: 25 + rng() * minutesSoFar,
        dur: Math.max(1.5, skewed(rng, typical, 0.35)),
      },
      schoolNow,
    );
  }
  add({ student: "s-noah", dest: "bath-2", status: "returned", ago: 17, dur: 5 }, schoolNow);

  // --- Right now: Mr. Okafor's class (the teacher persona) -------------------
  add({ student: "s-maya", dest: "bath-2", status: "active", ago: 3.2, planned: 6.5 }, schoolNow);
  add({ student: "s-sofia", dest: "bath-2", status: "returned", ago: 13, dur: 5.5, verified: false }, schoolNow);
  add({ student: "s-elijah", dest: "library", reason: "Print materials", status: "pending", ago: 1.1 }, schoolNow);
  add({ student: "s-grace", dest: "nurse", reason: "Not feeling well", status: "pending", ago: 0.5 }, schoolNow);

  // --- Right now: other classes -----------------------------------------
  add({ student: "s-ava", dest: "bath-1", status: "active", ago: 2.4, planned: 5 }, schoolNow);
  add({ student: "s-lucas", dest: "nurse", reason: "Not feeling well", status: "active", ago: 9.5, planned: 18 }, schoolNow);
  add({ student: "s-owen", dest: "bath-3", status: "active", ago: 12.6, planned: 15.5 }, schoolNow);
  add({ student: "s-nora", dest: "office", reason: "Called to the office", status: "active", ago: 4.3, planned: 8 }, schoolNow);
  add({ student: "s-benjamin", dest: "bath-2", status: "active", ago: 5.1, planned: 7 }, schoolNow);
  add({ student: "s-hazel", dest: "library", reason: "Research for classwork", status: "active", ago: 11.2, planned: 22 }, schoolNow);
  add({ student: "s-miles", dest: "bath-1", status: "active", ago: 1.3, planned: 5.5 }, schoolNow);
  add({ student: "s-felix", dest: "bath-3", status: "active", ago: 6.4, planned: 9.5 }, schoolNow);
  add({ student: "s-aaliyah", dest: "bath-2", status: "active", ago: 2.1, planned: 6 }, schoolNow);
  add({ student: "s-isaac", dest: "bath-2", status: "pending", ago: 0.7, autoIn: 25 }, schoolNow);
  add({ student: "s-leo", dest: "office", reason: "Drop off or pick up an item", status: "pending", ago: 1.4, autoIn: 40 }, schoolNow);
  add({ student: "s-zoe", dest: "bath-1", status: "returned", ago: 9, dur: 6, verified: false }, schoolNow);

  // Background-simulated students should behave consistently.
  for (const p of passes) {
    if (p.status === "pending" && p.studentId !== PERSONA.studentId && p.teacherId !== PERSONA.teacherId) {
      p.simOutcome = "approve";
    }
  }

  const activity = buildActivity(passes, schoolNow);

  return {
    version: STATE_VERSION,
    sessionId: `demo-${realNow}`,
    sessionStart: schoolNow,
    visited: [],
    role: "student",
    clockOffset,
    dayStart,
    passes,
    activity,
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    seq,
  };
}

/** Reconstruct an activity feed for today's seeded passes. */
function buildActivity(passes: Pass[], now: number): ActivityEvent[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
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
