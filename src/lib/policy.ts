import { PERIOD_CATEGORY_LABEL, blockAt, minuteOfDay, periodCategory } from "./schedule";
import { getDestination, getStudent } from "./school";
import type {
  DemoState,
  EscalationSettings,
  EscalationStage,
  ExceptionKind,
  GradeKey,
  Pass,
  PeriodCategory,
  PeriodRule,
  Settings,
  StudentException,
} from "./types";

const MIN = 60_000;

/* ------------------------------ Exceptions ------------------------------ */

export const EXCEPTION_META: Record<ExceptionKind, { label: string; description: string; supportive: boolean }> = {
  accommodation: {
    label: "Approved accommodation",
    description: "Requests are approved immediately and no ordinary limit (class, daily, capacity, period) can block access.",
    supportive: true,
  },
  "extended-time": { label: "Extended time", description: "Adds minutes to every pass time limit.", supportive: true },
  "limit-exempt": { label: "Limit exemption", description: "Exempt from class, school-wide and daily pass limits.", supportive: true },
  "auto-approve": { label: "Automatic approval", description: "Routine requests are approved without waiting for a teacher.", supportive: true },
  "daily-limit": {
    label: "Daily pass limit",
    description: "Limits routine passes per day. Never applies to urgent requests or approved accommodations.",
    supportive: false,
  },
};

export type ExceptionState = "scheduled" | "active" | "expired" | "revoked";

export function exceptionState(e: StudentException, now: number): ExceptionState {
  if (e.revokedAt) return "revoked";
  if (e.expiresAt && now >= e.expiresAt) return "expired";
  if (now < e.effectiveFrom) return "scheduled";
  return "active";
}

export function activeExceptions(state: Pick<DemoState, "exceptions">, studentId: string, now: number): StudentException[] {
  return state.exceptions.filter((e) => e.studentId === studentId && exceptionState(e, now) === "active");
}

export function exceptionSummary(e: StudentException): string {
  const meta = EXCEPTION_META[e.kind];
  if (e.kind === "extended-time") return `${meta.label} (+${e.extraMinutes ?? 0} min)`;
  if (e.kind === "daily-limit") return `${meta.label} (${e.dailyLimit ?? 0} per day)`;
  if (e.kind === "accommodation" && e.extraMinutes) return `${meta.label} (+${e.extraMinutes} min)`;
  return meta.label;
}

/* ------------------------------ Resolution ------------------------------ */

export function classLimitFor(settings: Settings, teacherId: string): number {
  return settings.classLimits[teacherId] ?? settings.classPassLimit;
}

export interface PolicyLayer {
  level: "school" | "period" | "grade" | "individual";
  title: string;
  detail: string[];
  /** Whether this layer changes anything for this request. */
  applied: boolean;
}

export interface PolicyBlock {
  code: "secure-mode" | "closed" | "unavailable" | "disabled" | "urgent-only" | "blackout" | "daily-limit" | "capacity" | "class-limit" | "school-limit";
  message: string;
}

export interface ResolvedPolicy {
  timeLimitMin: number;
  approval: "teacher" | "auto";
  classLimit: number;
  dailyLimit: number | null;
  routinePassesToday: number;
  destinationMax: number;
  /** Active passes at this destination right now (pass records, not occupancy). */
  activeAtDestination: number;
  period: { category: PeriodCategory; label: string; rule: PeriodRule };
  layers: PolicyLayer[];
  /** Highest-precedence layer that changes something. */
  controlling: PolicyLayer;
  accommodation: boolean;
  limitExempt: boolean;
  /** Reasons a routine request cannot be submitted now. Urgent requests skip all but closures. */
  requestBlocks: PolicyBlock[];
  /** Reasons a request cannot be approved right now without an audited override. */
  approvalBlocks: PolicyBlock[];
  /** When routine requests open again (school ms), if blocked by a time window. */
  opensAt?: number;
}

const LEVEL_RANK: Record<PolicyLayer["level"], number> = { school: 0, period: 1, grade: 2, individual: 3 };

function routinePassesToday(state: DemoState, studentId: string, now: number): number {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const listed = state.passes.filter((p) => p.studentId === studentId && p.startedAt && p.startedAt >= start.getTime() && !p.urgent && !p.accommodation).length;
  return listed + (state.hiddenToday?.[studentId] ?? 0);
}

export function resolvePolicy(state: DemoState, studentId: string, destinationId: string, now: number, opts: { excludePassId?: string; teacherId?: string } = {}): ResolvedPolicy {
  const s = state.settings;
  const dest = getDestination(destinationId);
  const dp = s.policies[destinationId];
  const student = getStudent(studentId);
  // The class they are leaving: the one they said, or their homeroom.
  const teacherId = opts.teacherId ?? state.passes.find((p) => p.id === opts.excludePassId)?.teacherId ?? student.teacherId;
  const gradeKey = String(student.grade) as GradeKey;
  const gr = s.gradeRules[gradeKey];
  const category = periodCategory(now);
  const pr = s.periodRules[category];
  const exc = activeExceptions(state, studentId, now);

  const accommodation = exc.some((e) => e.kind === "accommodation");
  const limitExempt = accommodation || exc.some((e) => e.kind === "limit-exempt");
  const autoException = exc.some((e) => e.kind === "auto-approve");
  const extraException = exc.filter((e) => e.kind === "extended-time" || e.kind === "accommodation").reduce((a, e) => a + (e.extraMinutes ?? 0), 0);
  const dailyException = exc.find((e) => e.kind === "daily-limit");

  const baseClassLimit = classLimitFor(s, teacherId);
  const classLimit = pr.classLimit ?? baseClassLimit;

  /* Layers, lowest to highest precedence */
  const schoolLayer: PolicyLayer = {
    level: "school",
    title: "School default",
    detail: [
      `${dest.name}: ${dp.timeLimitMin}-minute limit, ${dp.approval === "auto" ? "automatic approval" : "teacher approval"}`,
      `Up to ${dp.maxConcurrent} at once at this destination; up to ${baseClassLimit} out per class`,
    ],
    applied: true,
  };

  const periodDetail: string[] = [];
  if (pr.mode === "auto-approve") periodDetail.push("Routine requests approved automatically");
  if (pr.mode === "urgent-only") periodDetail.push("Only urgent requests accepted");
  if (pr.noPassFirstMin) periodDetail.push(`No routine passes in the first ${pr.noPassFirstMin} min of class`);
  if (pr.noPassLastMin) periodDetail.push(`No routine passes in the last ${pr.noPassLastMin} min of class`);
  if (pr.classLimit != null) periodDetail.push(`Up to ${pr.classLimit} out per class`);
  const periodLayer: PolicyLayer = {
    level: "period",
    title: `${PERIOD_CATEGORY_LABEL[category]} rule`,
    detail: periodDetail.length ? periodDetail : ["No changes to the school default"],
    applied: periodDetail.length > 0,
  };

  const gradeDetail: string[] = [];
  if (gr.dailyLimit != null) gradeDetail.push(`Up to ${gr.dailyLimit} routine passes per day`);
  if (gr.extraMinutes) gradeDetail.push(`${gr.extraMinutes > 0 ? "+" : ""}${gr.extraMinutes} min on every time limit`);
  if (gr.approval === "auto") gradeDetail.push("Routine requests approved automatically");
  const gradeLayer: PolicyLayer = {
    level: "grade",
    title: `Grade ${gradeKey} policy`,
    detail: gradeDetail.length ? gradeDetail : ["No changes to the school default"],
    applied: gradeDetail.length > 0,
  };

  const individualLayer: PolicyLayer = {
    level: "individual",
    title: "Student exception",
    detail: exc.length ? exc.map(exceptionSummary) : ["None on file"],
    applied: exc.length > 0,
  };

  const layers = [schoolLayer, periodLayer, gradeLayer, individualLayer];
  const controlling = [...layers].reverse().find((l) => l.applied) ?? schoolLayer;

  /* Effective values */
  const timeLimitMin = Math.max(1, dp.timeLimitMin + gr.extraMinutes + extraException);
  const autoByPolicy = dp.approval === "auto" || pr.mode === "auto-approve" || gr.approval === "auto" || autoException || accommodation;
  let dailyLimit: number | null = gr.dailyLimit;
  if (dailyException?.dailyLimit != null) dailyLimit = dailyException.dailyLimit;
  if (limitExempt) dailyLimit = null;
  const used = routinePassesToday(state, studentId, now);

  /* Request blocks */
  const requestBlocks: PolicyBlock[] = [];
  let opensAt: number | undefined;
  if (state.secure) requestBlocks.push({ code: "secure-mode", message: "Routine passes are paused at your school right now. If you need urgent help, choose an urgent request. A teacher decides." });
  if (!dp.enabled) requestBlocks.push({ code: "disabled", message: `${dest.name} is not offered at this school right now.` });
  if (dp.status === "closed") requestBlocks.push({ code: "closed", message: `${dest.name} is closed${dp.statusReason ? `: ${dp.statusReason}` : "."}` });
  if (dp.status === "unavailable") requestBlocks.push({ code: "unavailable", message: `${dest.name} is temporarily unavailable${dp.statusReason ? `: ${dp.statusReason}` : "."}` });
  if (!accommodation) {
    if (pr.mode === "urgent-only") requestBlocks.push({ code: "urgent-only", message: `${PERIOD_CATEGORY_LABEL[category]}: only urgent requests are accepted right now.` });
    const block = blockAt(now);
    if (block.kind === "class") {
      const m = minuteOfDay(now);
      const day = new Date(now);
      day.setUTCHours(0, 0, 0, 0);
      if (pr.noPassFirstMin && m - block.start < pr.noPassFirstMin) {
        opensAt = day.getTime() + (block.start + pr.noPassFirstMin) * MIN;
        requestBlocks.push({ code: "blackout", message: `Routine passes open ${pr.noPassFirstMin} minutes into class.` });
      } else if (pr.noPassLastMin && block.end - m < pr.noPassLastMin) {
        requestBlocks.push({ code: "blackout", message: `Routine passes pause in the last ${pr.noPassLastMin} minutes of class.` });
      }
    }
    if (dailyLimit != null && used >= dailyLimit) {
      requestBlocks.push({ code: "daily-limit", message: `Daily limit reached (${used} of ${dailyLimit} routine passes today).` });
    }
  }

  /* Approval blocks (an audited override can still approve) */
  const approvalBlocks: PolicyBlock[] = [];
  if (state.secure) approvalBlocks.push({ code: "secure-mode", message: "Emergency Secure Mode is on. Routine passes are paused." });
  const atDest = state.passes.filter((p) => p.status === "active" && p.destinationId === destinationId && p.id !== opts.excludePassId).length;
  if (!limitExempt) {
    if (atDest >= dp.maxConcurrent) approvalBlocks.push({ code: "capacity", message: `${dest.name} is at its ${dp.maxConcurrent}-pass limit.` });
    const outOfClass = state.passes.filter((p) => p.status === "active" && p.teacherId === teacherId && p.id !== opts.excludePassId).length;
    if (outOfClass >= classLimit) approvalBlocks.push({ code: "class-limit", message: `Class limit reached (${outOfClass} of ${classLimit} out).` });
    const schoolwide = state.passes.filter((p) => p.status === "active" && p.id !== opts.excludePassId).length;
    if (schoolwide >= s.maxSchoolwidePasses) approvalBlocks.push({ code: "school-limit", message: `School-wide limit reached (${s.maxSchoolwidePasses} passes).` });
  }

  return {
    timeLimitMin,
    approval: autoByPolicy ? "auto" : "teacher",
    classLimit,
    dailyLimit,
    routinePassesToday: used,
    destinationMax: dp.maxConcurrent,
    activeAtDestination: atDest,
    period: { category, label: PERIOD_CATEGORY_LABEL[category], rule: pr },
    layers,
    controlling,
    accommodation,
    limitExempt,
    requestBlocks,
    approvalBlocks,
    opensAt,
  };
}

/** Closure blocks apply to urgent requests too (send the student somewhere open instead). */
export const isClosureBlock = (b: PolicyBlock) => b.code === "closed" || b.code === "unavailable" || b.code === "disabled";

export function controllingLabel(r: ResolvedPolicy): string {
  return r.controlling.level === "school" ? "School default" : r.controlling.title;
}

export const layerRank = (l: PolicyLayer) => LEVEL_RANK[l.level];

/* ------------------------------ Escalation ------------------------------ */

export const STAGE_RANK: Record<EscalationStage, number> = { active: 0, approaching: 1, overdue: 2, unresolved: 3 };

export function passLimitMin(pass: Pass, settings: Settings): number {
  return pass.limitMin ?? settings.policies[pass.destinationId]?.timeLimitMin ?? 10;
}

export function thresholds(limitMin: number, e: EscalationSettings) {
  return {
    reminder: Math.max(0, limitMin - e.reminderBeforeMin),
    overdue: limitMin + e.overdueGraceMin,
    unresolved: limitMin + Math.max(e.unresolvedAfterMin, e.overdueGraceMin + 1),
  };
}

export function stageFor(pass: Pass, now: number, settings: Settings): EscalationStage {
  if (pass.status !== "active" || !pass.startedAt) return "active";
  const elapsedMin = (now - pass.startedAt) / MIN;
  const t = thresholds(passLimitMin(pass, settings), settings.escalation);
  if (elapsedMin >= t.unresolved) return "unresolved";
  if (elapsedMin > t.overdue) return "overdue";
  if (elapsedMin >= t.reminder) return "approaching";
  return "active";
}

/** Neutral operational status shown in queues. */
export type OperationalStatus = "active" | "approaching" | "overdue" | "unresolved" | "awaiting-confirmation" | "on-hold";

export const OPERATIONAL_LABEL: Record<OperationalStatus, string> = {
  active: "Active",
  approaching: "Approaching time limit",
  overdue: "Overdue",
  unresolved: "Unresolved",
  "awaiting-confirmation": "Return awaiting confirmation",
  "on-hold": "Follow-up alerts paused",
};

export function operationalStatus(pass: Pass, now: number, settings: Settings): OperationalStatus | null {
  if (pass.status === "returned" && pass.returnVerified === false) return "awaiting-confirmation";
  if (pass.status !== "active") return null;
  if (pass.escalation?.hold) return "on-hold";
  return stageFor(pass, now, settings);
}
