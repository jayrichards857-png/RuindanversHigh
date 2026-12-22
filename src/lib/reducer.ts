import { bathroomDecision, type OccupancyReading } from "./auto-approval";
import { REPORT_KINDS, reportPlaceName, type ReportKind } from "./reports";
import { STAGE_RANK, controllingLabel, isClosureBlock, passLimitMin, resolvePolicy, stageFor, thresholds, type PolicyBlock } from "./policy";
import { formatClock } from "./format";
import { describeSettingsChange, same, type HistoryEntry } from "./settings-history";
import { PERSONA, SCHOOL, getDestination, getFacility, getStudent, getTeacher, studentName } from "./school";
import type {
  ActivityEvent,
  Announcement,
  AuditAction,
  AuditEntry,
  DecisionSource,
  DemoState,
  DestinationPolicy,
  OpsAlert,
  Pass,
  Role,
  Settings,
  StudentException,
} from "./types";

const MIN = 60_000;
const MAX_ACTIVITY = 150;
const MAX_AUDIT = 900;
const MAX_ALERTS = 220;

/** Who performed an action, for the audit log. */
export interface Actor {
  name: string;
  role: string;
  /** The account, when someone signed in did it. Names are not unique; this is. */
  id?: string;
}

export const SYSTEM: Actor = { name: "RealPass system", role: "System" };

export type AlertSpec = Pick<OpsAlert, "key" | "type" | "severity" | "title" | "detail" | "scope"> &
  Partial<Pick<OpsAlert, "facilityId" | "destinationId" | "passId" | "teacherId" | "why" | "source" | "sensorId" | "zoneId">>;

export type Action =
  | { type: "SET_ROLE"; role: Role }
  | {
      type: "REQUEST";
      now: number;
      studentId: string;
      /** Whose class they are in now. Their homeroom when left out. */
      teacherId?: string;
      destinationId: string;
      reason: string;
      note?: string;
      urgent?: boolean;
      autoDecideAt?: number;
      plannedMinutes?: number;
      simOutcome?: Pass["simOutcome"];
      /** Anonymous occupancy reading for the destination at request time (bathrooms only). */
      occupancy?: OccupancyReading;
    }
  | { type: "DECIDE"; now: number; passId: string; approve: boolean; by: DecisionSource; actor: Actor; reason?: string; override?: boolean }
  | { type: "CANCEL"; now: number; passId: string }
  | { type: "REQUEST_INFO"; now: number; passId: string; question: string; actor: Actor }
  | { type: "ANSWER_INFO"; now: number; passId: string; answer: string; autoDecideAt?: number }
  | { type: "RETURN"; now: number; passId: string; by: "student" | "teacher" | "admin"; actor?: Actor; autoVerify?: boolean; reason?: string }
  | { type: "VERIFY"; now: number; passId: string; actor: Actor }
  | { type: "EXTEND"; now: number; passId: string; minutes: number; actor: Actor; reason?: string }
  | { type: "HOLD_ESCALATION"; now: number; passId: string; actor: Actor; reason: string }
  | { type: "TICK"; now: number }
  | { type: "UPDATE_SETTINGS"; now: number; patch: Partial<Settings>; actor: Actor; reason?: string }
  | { type: "UPDATE_POLICY"; now: number; destinationId: string; patch: Partial<DestinationPolicy>; actor: Actor; reason?: string }
  | { type: "ALERT_ACTION"; now: number; alertId: string; op: "acknowledge" | "assign" | "resolve" | "reopen" | "note"; actor: Actor; assignee?: string; note?: string }
  | { type: "UPSERT_ALERT"; now: number; spec: AlertSpec }
  | { type: "REPORT"; now: number; actor: Actor; kind: ReportKind; placeId: string; note?: string; passId?: string }
  | { type: "RESOLVE_ALERT"; now: number; key: string; note: string }
  | { type: "PUBLISH_ANNOUNCEMENT"; now: number; announcement: Omit<Announcement, "id" | "createdAt" | "createdBy">; actor: Actor }
  | { type: "WITHDRAW_ANNOUNCEMENT"; now: number; id: string; actor: Actor }
  | { type: "ADD_EXCEPTION"; now: number; exception: Omit<StudentException, "id" | "createdAt" | "history" | "authorizedBy">; actor: Actor }
  | { type: "REVOKE_EXCEPTION"; now: number; id: string; actor: Actor; note: string }
  | { type: "REVIEW_EXCEPTION"; now: number; id: string; actor: Actor; note: string; reviewAt?: number }
  | { type: "SET_COVERAGE"; now: number; teacherId: string; substitute: string; reason: string; actor: Actor }
  | { type: "END_COVERAGE"; now: number; teacherId: string; actor: Actor }
  | { type: "MARK_READ"; role: Role; ids: string[] }
  | { type: "CHAT_SEND"; now: number; author: string; authorRole: string; text: string; simulated?: boolean }
  | { type: "CHAT_READ"; role: "teacher" | "admin"; at: number }
  | { type: "SECURE_START"; now: number; actor: Actor; drill: boolean; note?: string }
  | { type: "SECURE_END"; now: number; actor: Actor; note?: string }
  | { type: "CHECK_AREA"; now: number; actor: Actor; areaId: string; name: string }
  | { type: "SOMEONE_THERE"; now: number; actor: Actor; areaId: string; name: string }
  | { type: "END_CHECK"; now: number; areaId: string; why: string }
  | { type: "FORGET_CHECKS"; before: number }
  | { type: "AUDIT"; now: number; actor: Actor; entry: HistoryEntry }
  | { type: "LOG"; event: Omit<ActivityEvent, "id"> }
  | { type: "VISIT"; key: string }
  | { type: "REPLACE"; state: DemoState };

/* -------------------------------- Helpers -------------------------------- */

function log(state: DemoState, event: Omit<ActivityEvent, "id">): DemoState {
  const entry: ActivityEvent = { ...event, id: `A-${state.seq}` };
  return { ...state, seq: state.seq + 1, activity: [entry, ...state.activity].slice(0, MAX_ACTIVITY) };
}

function audit(state: DemoState, now: number, actor: Actor, entry: HistoryEntry): DemoState {
  const row: AuditEntry = { ...entry, id: `AU-${state.seq}`, at: now, actor: actor.name, actorRole: actor.role, actorId: actor.id };
  return { ...state, seq: state.seq + 1, audit: [row, ...state.audit].slice(0, MAX_AUDIT) };
}

function capAlerts(alerts: OpsAlert[]): OpsAlert[] {
  if (alerts.length <= MAX_ALERTS) return alerts;
  const open = alerts.filter((a) => a.status !== "resolved");
  const resolved = alerts.filter((a) => a.status === "resolved").sort((a, b) => b.updatedAt - a.updatedAt);
  return [...open, ...resolved.slice(0, Math.max(0, MAX_ALERTS - open.length))];
}

const isOpen = (a: OpsAlert) => a.status !== "resolved";

function upsertAlert(state: DemoState, spec: AlertSpec, now: number, historyNote: string, extraHistory: OpsAlert["history"] = []): DemoState {
  const existing = state.alerts.find((a) => a.key === spec.key && isOpen(a));
  if (existing) {
    const changed = existing.type !== spec.type || existing.severity !== spec.severity;
    const updated: OpsAlert = {
      ...existing,
      ...spec,
      updatedAt: now,
      history: changed ? [...existing.history, ...extraHistory, { at: now, by: SYSTEM.name, action: historyNote }] : existing.history,
    };
    return { ...state, alerts: state.alerts.map((a) => (a.id === existing.id ? updated : a)) };
  }
  const alert: OpsAlert = {
    ...spec,
    id: `AL-${state.seq}`,
    createdAt: now,
    updatedAt: now,
    status: "open",
    history: [...extraHistory, { at: now, by: SYSTEM.name, action: historyNote }],
  };
  return { ...state, seq: state.seq + 1, alerts: capAlerts([alert, ...state.alerts]) };
}

function resolveAlertKey(state: DemoState, key: string, now: number, note: string, by = SYSTEM.name): DemoState {
  if (!state.alerts.some((a) => a.key === key && isOpen(a))) return state;
  return {
    ...state,
    alerts: state.alerts.map((a) =>
      a.key === key && isOpen(a)
        ? { ...a, status: "resolved", updatedAt: now, resolutionNote: note, history: [...a.history, { at: now, by, action: "Resolved", note }] }
        : a,
    ),
  };
}

function updatePass(state: DemoState, id: string, fn: (p: Pass) => Pass): DemoState {
  return { ...state, passes: state.passes.map((p) => (p.id === id ? fn(p) : p)) };
}

const who = (p: Pass) => studentName(p.studentId);
const where = (p: Pass) => getDestination(p.destinationId).name;
const kindWord = (p: Pass) => {
  const k = getDestination(p.destinationId).kind;
  return k === "office" ? "main office" : k;
};
/**
 * How the change history names a pass. The history is kept for years, so for a
 * bathroom it has the pass number only: never who went, or to which one.
 */
const about = (p: Pass): Pick<HistoryEntry, "target" | "studentId" | "destinationId"> =>
  getDestination(p.destinationId).kind === "bathroom" ? { target: `Pass ${p.id} · Bathroom` } : { target: `Pass ${p.id} · ${who(p)} · ${where(p)}`, studentId: p.studentId, destinationId: p.destinationId };

function blockToDenial(b: PolicyBlock): string {
  if (b.code === "class-limit" || b.code === "school-limit") return "Too many students out of class right now";
  if (b.code === "capacity") return "Destination is busy — try again shortly";
  return b.message;
}

function decide(state: DemoState, pass: Pass, approve: boolean, by: DecisionSource, actor: Actor, now: number, reason?: string, override?: boolean): DemoState {
  if (pass.status !== "pending") return state; // expired, cancelled or already decided requests cannot be decided
  let next = state;
  if (approve) {
    const policy = resolvePolicy(state, pass.studentId, pass.destinationId, now, { excludePassId: pass.id });
    if (policy.requestBlocks.some(isClosureBlock)) return state;
    if (policy.approvalBlocks.length && !override && !pass.urgent) return state;
    next = updatePass(next, pass.id, (p) => ({
      ...p,
      status: "active",
      decidedAt: now,
      decidedBy: by,
      decidedByName: actor.name,
      startedAt: now,
      autoDecideAt: undefined,
      limitMin: policy.timeLimitMin,
      policySource: override ? "Staff override" : controllingLabel(policy),
      accommodation: policy.accommodation || undefined,
    }));
    next = audit(next, now, actor, {
      action: override ? "pass.override" : "pass.approved",
      ...about(pass),
      next: `Active · ${policy.timeLimitMin}-minute limit`,
      reason: override ? (policy.approvalBlocks.length ? `Approved over limit: ${policy.approvalBlocks.map((b) => b.message).join(" ")}${reason ? ` — ${reason}` : ""}` : reason) : undefined,
    });
  } else {
    next = updatePass(next, pass.id, (p) => ({
      ...p,
      status: "denied",
      decidedAt: now,
      decidedBy: by,
      decidedByName: actor.name,
      denialReason: reason,
      autoDecideAt: undefined,
    }));
    next = audit(next, now, actor, { action: "pass.denied", ...about(pass), reason });
  }
  const suffix = by === "simulated-teacher" ? " (simulated teacher response)" : by === "admin" ? " by an administrator" : override ? " with a staff override" : "";
  return log(next, {
    at: now,
    kind: approve ? "approved" : "denied",
    passId: pass.id,
    text: approve ? `${who(pass)}'s pass to ${where(pass)} was approved${suffix}` : `${who(pass)}'s request for ${where(pass)} was denied${suffix}`,
  });
}

function teacherActor(teacherId: string, simulated = false): Actor {
  const t = getTeacher(teacherId);
  return { name: simulated ? `${t.displayName} (simulated)` : t.displayName, role: "Teacher" };
}

/** What changed in a place's pass rules. An open/closed change has its own history entry, which carries the closure reason. */
function summarizePolicyChange(prev: DestinationPolicy, next: DestinationPolicy): { prev: string; next: string } {
  const parts: [string, string][] = [];
  if ((next.name || "") !== (prev.name || "")) parts.push([`name "${prev.name || "default"}"`, `name "${next.name || "default"}"`]);
  if ((next.location || "") !== (prev.location || "")) parts.push([`location "${prev.location || "default"}"`, `location "${next.location || "default"}"`]);
  if (next.timeLimitMin !== prev.timeLimitMin) parts.push([`${prev.timeLimitMin} min`, `${next.timeLimitMin} min`]);
  if (next.maxConcurrent !== prev.maxConcurrent) parts.push([`max ${prev.maxConcurrent}`, `max ${next.maxConcurrent}`]);
  if (next.approval !== prev.approval) parts.push([`${prev.approval} approval`, `${next.approval} approval`]);
  if (next.enabled !== prev.enabled) parts.push([prev.enabled ? "offered" : "not offered", next.enabled ? "offered" : "not offered"]);
  if (next.status === prev.status) {
    const reason = (p: DestinationPolicy) => `closure reason "${p.statusReason || "none"}"`;
    const until = (p: DestinationPolicy) => (p.statusUntil ? `reopens ${formatClock(p.statusUntil)}` : "no reopening time");
    if ((next.statusReason || "") !== (prev.statusReason || "")) parts.push([reason(prev), reason(next)]);
    if (next.statusUntil !== prev.statusUntil) parts.push([until(prev), until(next)]);
  }
  return { prev: parts.map((p) => p[0]).join(", "), next: parts.map((p) => p[1]).join(", ") };
}

const STATUS_LABEL: Record<DestinationPolicy["status"], string> = { available: "Available", unavailable: "Temporarily unavailable", closed: "Closed" };

/* -------------------------------- Reducer -------------------------------- */

export function reducer(state: DemoState, action: Action): DemoState {
  switch (action.type) {
    case "SET_ROLE":
      return state.role === action.role ? state : { ...state, role: action.role };

    case "REQUEST": {
      const { now } = action;
      const existing = state.passes.find((p) => p.studentId === action.studentId && (p.status === "pending" || p.status === "active"));
      if (existing) return state;
      const student = getStudent(action.studentId);
      const teacherId = action.teacherId ?? student.teacherId;
      if (!teacherId) return state; // no homeroom, and they didn't say whose class they are in
      const policy = resolvePolicy(state, action.studentId, action.destinationId, now, { teacherId });
      if (policy.requestBlocks.some(isClosureBlock)) return state;
      if (!action.urgent && policy.requestBlocks.length) return state;
      const coverage = state.coverage.find((c) => c.teacherId === teacherId);
      const pass: Pass = {
        id: `P-${1000 + state.seq}`,
        studentId: action.studentId,
        teacherId,
        destinationId: action.destinationId,
        reason: action.reason,
        note: action.note?.trim() || undefined,
        status: "pending",
        requestedAt: now,
        autoDecideAt: action.autoDecideAt,
        plannedMinutes: action.plannedMinutes,
        simOutcome: action.simOutcome,
        coveredBy: coverage?.substitute,
      };
      const startNow = (source: string, extra: Partial<Pass>): Pass => ({
        ...pass,
        ...extra,
        status: "active",
        decidedAt: now,
        decidedBy: "policy",
        decidedByName: source,
        startedAt: now,
        autoDecideAt: undefined,
        limitMin: policy.timeLimitMin,
      });
      let next: DemoState;
      if (action.urgent && state.secure) {
        // In Emergency Secure Mode nobody is sent into the hallway without a person deciding it.
        next = { ...state, seq: state.seq + 1, passes: [...state.passes, { ...pass, urgent: true, autoDecideAt: undefined, autoNote: "Emergency Secure Mode is on, so a teacher decides." }] };
        return log(next, { at: now, kind: "requested", passId: pass.id, text: `${who(pass)} asked for an urgent pass to ${where(pass)} during Emergency Secure Mode — a teacher decides` });
      }
      if (action.urgent) {
        const urgent = startNow("Urgent access policy", { urgent: true, policySource: "Urgent access" });
        next = { ...state, seq: state.seq + 1, passes: [...state.passes, urgent] };
        next = log(next, { at: now, kind: "requested", passId: pass.id, text: `${who(pass)} used urgent access to ${where(pass)}` });
        next = log(next, { at: now, kind: "approved", passId: pass.id, text: `${who(pass)}'s urgent pass started immediately — teacher notified` });
        next = audit(next, now, SYSTEM, {
          action: "pass.override",
          ...about(pass),
          next: "Active (urgent access)",
          reason: `Urgent health or safety request${action.note && getDestination(pass.destinationId).kind !== "bathroom" ? `: ${action.note}` : ""}. Ordinary limits do not apply.`,
        });
        return next;
      }
      if (policy.accommodation) {
        const acc = startNow("Accommodation policy", { accommodation: true, policySource: "Student exception: Approved accommodation" });
        next = { ...state, seq: state.seq + 1, passes: [...state.passes, acc] };
        next = log(next, { at: now, kind: "approved", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} started under an approved accommodation` });
        return next;
      }
      // Bathrooms: occupancy-based automatic approval with a safe fallback.
      const bathroom = bathroomDecision(state.settings, policy, action.destinationId, action.occupancy);
      if (bathroom) {
        if (bathroom.kind === "wait") return state;
        if (bathroom.kind === "approve") {
          const auto = startNow("Automatic approval", { policySource: controllingLabel(policy), autoNote: bathroom.note });
          next = { ...state, seq: state.seq + 1, passes: [...state.passes, auto] };
          return log(next, { at: now, kind: "approved", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} was approved automatically (${bathroom.note.replace(/^Approved automatically: /, "")})` });
        }
        const routed: Pass = { ...pass, autoNote: bathroom.note };
        next = { ...state, seq: state.seq + 1, passes: [...state.passes, routed] };
        return log(next, { at: now, kind: "requested", passId: pass.id, text: `${who(pass)} requested a pass to ${where(pass)} — sent to a teacher: ${bathroom.note}` });
      }
      if (policy.approval === "auto" && policy.approvalBlocks.length === 0) {
        const auto = startNow("Automatic approval (policy)", { policySource: controllingLabel(policy) });
        next = { ...state, seq: state.seq + 1, passes: [...state.passes, auto] };
        next = log(next, { at: now, kind: "approved", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} was approved automatically by policy` });
        return next;
      }
      next = { ...state, seq: state.seq + 1, passes: [...state.passes, pass] };
      return log(next, { at: now, kind: "requested", passId: pass.id, text: `${who(pass)} requested a pass to ${where(pass)}` });
    }

    case "DECIDE": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass) return state;
      return decide(state, pass, action.approve, action.by, action.actor, action.now, action.reason, action.override);
    }

    case "CANCEL": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "pending") return state;
      const next = updatePass(state, pass.id, (p) => ({ ...p, status: "cancelled", decidedAt: action.now, autoDecideAt: undefined }));
      return log(next, { at: action.now, kind: "cancelled", passId: pass.id, text: `${who(pass)} cancelled a request for ${where(pass)}` });
    }

    case "REQUEST_INFO": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "pending") return state;
      // Only demo schools have simulated students who answer by themselves.
      const simulatedStudent = SCHOOL.demo && pass.studentId !== PERSONA.studentId;
      let next = updatePass(state, pass.id, (p) => ({
        ...p,
        autoDecideAt: undefined,
        info: { question: action.question, askedAt: action.now, askedBy: action.actor.name },
        autoAnswerAt: simulatedStudent ? action.now + (8 + Math.round((pass.requestedAt / 1000) % 7)) * 1000 : undefined,
      }));
      next = audit(next, action.now, action.actor, { action: "pass.info-requested", ...about(pass), reason: action.question });
      return log(next, { at: action.now, kind: "requested", passId: pass.id, text: `${action.actor.name} asked ${who(pass)} for more information` });
    }

    case "ANSWER_INFO": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "pending" || !pass.info || pass.info.answer) return state;
      const next = updatePass(state, pass.id, (p) => ({
        ...p,
        info: { ...p.info!, answer: action.answer.trim() || "(no details given)", answeredAt: action.now },
        autoAnswerAt: undefined,
        autoDecideAt: action.autoDecideAt,
      }));
      return log(next, { at: action.now, kind: "requested", passId: pass.id, text: `${who(pass)} answered the teacher's question` });
    }

    case "RETURN": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "active") return state;
      const { now } = action;
      const verified = action.by !== "student" || !!action.autoVerify;
      let next = updatePass(state, pass.id, (p) => ({
        ...p,
        status: "returned",
        endedAt: now,
        endedBy: action.by,
        returnVerified: verified,
        confirmedAt: verified ? now : undefined,
        confirmedBy: verified && action.by !== "student" ? action.actor?.name : undefined,
      }));
      next = resolveAlertKey(next, `pass:${pass.id}`, now, action.by === "student" ? "Student reported they are back" : "Pass ended by staff");
      if (action.by !== "student" && action.actor) {
        next = audit(next, now, action.actor, {
          action: "pass.ended",
          ...about(pass),
          prev: "Active",
          next: "Ended",
          reason: action.reason ?? "Ended by staff",
        });
      }
      const text =
        action.by === "student"
          ? verified
            ? `${who(pass)} returned from ${where(pass)}`
            : `${who(pass)} checked back in from ${where(pass)} — awaiting teacher confirmation`
          : `${who(pass)}'s pass to ${where(pass)} was ended by ${action.actor?.name ?? (action.by === "admin" ? "an administrator" : "the teacher")}`;
      return log(next, { at: now, kind: action.by === "student" ? "returned" : "ended", passId: pass.id, text });
    }

    case "VERIFY": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "returned" || pass.returnVerified) return state;
      let next = updatePass(state, pass.id, (p) => ({ ...p, returnVerified: true, confirmedAt: action.now, confirmedBy: action.actor.name }));
      next = resolveAlertKey(next, `return:${pass.id}`, action.now, `Return confirmed by ${action.actor.name}`, action.actor.name);
      next = audit(next, action.now, action.actor, { action: "pass.return-confirmed", ...about(pass), prev: "Awaiting confirmation", next: "Confirmed" });
      return log(next, { at: action.now, kind: "verified", passId: pass.id, text: `Return confirmed for ${who(pass)} (${where(pass)})` });
    }

    case "EXTEND": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "active") return state;
      const before = passLimitMin(pass, state.settings);
      const after = before + action.minutes;
      let next = updatePass(state, pass.id, (p) => ({ ...p, limitMin: after, extensions: [...(p.extensions ?? []), { at: action.now, by: action.actor.name, minutes: action.minutes }] }));
      const updated = next.passes.find((p) => p.id === pass.id)!;
      const stage = stageFor(updated, action.now, next.settings);
      if (updated.escalation && STAGE_RANK[stage] < STAGE_RANK[updated.escalation.stage]) {
        next = updatePass(next, pass.id, (p) => ({ ...p, escalation: { ...p.escalation!, stage } }));
        if (stage === "active" || stage === "approaching") next = resolveAlertKey(next, `pass:${pass.id}`, action.now, `Time extended by ${action.minutes} min`, action.actor.name);
      }
      next = audit(next, action.now, action.actor, {
        action: "pass.extended",
        ...about(pass),
        prev: `${before} min`,
        next: `${after} min`,
        reason: action.reason ?? "Temporary exception",
      });
      return log(next, { at: action.now, kind: "admin", passId: pass.id, text: `${action.actor.name} extended ${who(pass)}'s pass by ${action.minutes} min` });
    }

    case "HOLD_ESCALATION": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "active") return state;
      let next = updatePass(state, pass.id, (p) => ({
        ...p,
        escalation: { ...(p.escalation ?? { stage: stageFor(p, action.now, state.settings) }), hold: { at: action.now, by: action.actor.name, reason: action.reason } },
      }));
      next = resolveAlertKey(next, `pass:${pass.id}`, action.now, `Escalation paused: ${action.reason}`, action.actor.name);
      next = audit(next, action.now, action.actor, { action: "escalation.hold", ...about(pass), reason: action.reason, next: "Escalation paused" });
      return log(next, { at: action.now, kind: "escalation", passId: pass.id, text: `${action.actor.name} paused escalation for ${who(pass)}: ${action.reason}` });
    }

    case "TICK":
      return tick(state, action.now);

    case "UPDATE_SETTINGS": {
      const { now, actor, reason } = action;
      const { policies, ...patch } = action.patch;
      const settings: Settings = { ...state.settings, ...patch };
      let next: DemoState = { ...state, settings };
      for (const entry of describeSettingsChange(state.settings, settings)) next = audit(next, now, actor, { ...entry, reason });
      // Pass rules for a place always go through UPDATE_POLICY, so closures raise the same alerts and history.
      for (const [destinationId, policy] of Object.entries(policies ?? {})) {
        const prev = state.settings.policies[destinationId];
        if (!prev || same(prev, policy)) continue;
        const cleared = Object.fromEntries(Object.keys(prev).map((k) => [k, undefined]));
        next = reducer(next, { type: "UPDATE_POLICY", now, destinationId, patch: { ...cleared, ...policy }, actor, reason });
      }
      return next;
    }

    case "UPDATE_POLICY": {
      const prev = state.settings.policies[action.destinationId];
      if (!prev) return state;
      const merged: DestinationPolicy = { ...prev, ...action.patch };
      if (merged.status === "available") {
        merged.statusReason = undefined;
        merged.statusUntil = undefined;
      }
      let next: DemoState = {
        ...state,
        settings: { ...state.settings, policies: { ...state.settings.policies, [action.destinationId]: merged } },
      };
      const dest = getDestination(action.destinationId);
      const { now } = action;
      if (action.patch.status !== undefined && action.patch.status !== prev.status) {
        next = audit(next, now, action.actor, {
          action: "destination.status",
          target: dest.name,
          destinationId: dest.id,
          prev: STATUS_LABEL[prev.status],
          next: STATUS_LABEL[merged.status],
          reason: merged.statusReason ?? action.reason,
        });
        if (merged.status === "available") {
          next = resolveAlertKey(next, `closure:${dest.id}`, now, `Reopened by ${action.actor.name}`, action.actor.name);
          next = log(next, { at: now, kind: "admin", text: `${dest.name} reopened by ${action.actor.name}` });
        } else {
          next = upsertAlert(
            next,
            {
              key: `closure:${dest.id}`,
              type: "closure",
              severity: "warning",
              scope: "admin",
              destinationId: dest.id,
              title: `${dest.name} ${merged.status === "closed" ? "closed" : "temporarily unavailable"}`,
              detail: merged.statusReason ?? "No reason given",
            },
            now,
            `Status set by ${action.actor.name}`,
          );
          next = log(next, { at: now, kind: "admin", text: `${dest.name} marked ${STATUS_LABEL[merged.status].toLowerCase()} by ${action.actor.name}${merged.statusReason ? ` — ${merged.statusReason}` : ""}` });
        }
      }
      const diff = summarizePolicyChange(prev, merged);
      if (diff.next) {
        next = audit(next, now, action.actor, { action: "destination.updated", target: dest.name, destinationId: dest.id, prev: diff.prev, next: diff.next, reason: action.reason });
      }
      return next;
    }

    case "ALERT_ACTION": {
      const alert = state.alerts.find((a) => a.id === action.alertId);
      if (!alert) return state;
      const { now, actor } = action;
      let patch: Partial<OpsAlert> = {};
      let label = "";
      if (action.op === "acknowledge") {
        if (alert.status !== "open") return state;
        patch = { status: "acknowledged" };
        label = "Acknowledged";
      } else if (action.op === "assign") {
        patch = { assignee: action.assignee };
        label = `Assigned to ${action.assignee}`;
      } else if (action.op === "resolve") {
        if (alert.status === "resolved") return state;
        patch = { status: "resolved", resolutionNote: action.note };
        label = "Resolved";
      } else if (action.op === "reopen") {
        if (alert.status !== "resolved") return state;
        patch = { status: "open", resolutionNote: undefined };
        label = "Reopened";
      } else {
        label = "Note added";
      }
      const updated: OpsAlert = { ...alert, ...patch, updatedAt: now, history: [...alert.history, { at: now, by: actor.name, action: label, note: action.note }] };
      let next: DemoState = { ...state, alerts: state.alerts.map((a) => (a.id === alert.id ? updated : a)) };
      next = audit(next, now, actor, { action: "alert.updated", target: alert.title, destinationId: alert.destinationId, prev: alert.status, next: updated.status, reason: action.note ? `${label}: ${action.note}` : label });
      return next;
    }

    case "REPORT": {
      const { now, actor } = action;
      const place = reportPlaceName(action.placeId);
      const pass = action.passId ? state.passes.find((p) => p.id === action.passId) : undefined;
      if (!place) return state;
      const kind = REPORT_KINDS[action.kind];
      const alert: OpsAlert = {
        id: `AL-${state.seq}`,
        key: `report:${state.seq}`,
        type: "staff-report",
        severity: kind.severity,
        title: `${kind.label}: ${place}`,
        detail: [pass && `${who(pass)}, ${where(pass)} pass.`, action.note ?? `Reported by ${actor.name}.`].filter(Boolean).join(" "),
        why: `${actor.name} (${actor.role.toLowerCase()}) saw this and sent it from the hall monitor screen.`,
        source: "staff",
        scope: "admin",
        passId: pass?.id,
        reportedBy: actor.id,
        createdAt: now,
        updatedAt: now,
        status: "open",
        history: [{ at: now, by: actor.name, action: "Reported", note: action.note }],
      };
      return { ...state, seq: state.seq + 1, alerts: capAlerts([alert, ...state.alerts]) };
    }

    case "UPSERT_ALERT":
      return upsertAlert(
        state,
        action.spec,
        action.now,
        action.spec.source === "anonymous-sensors"
          ? `Detected ${SCHOOL.demo ? "by RealPass AI (simulated) " : ""}from anonymous counts`
          : action.spec.source === "pass-requests"
            ? `Detected ${SCHOOL.demo ? "by RealPass AI (simulated) " : ""}from pass requests`
            : "Raised by monitoring",
      );

    case "RESOLVE_ALERT":
      return resolveAlertKey(state, action.key, action.now, action.note);

    case "PUBLISH_ANNOUNCEMENT": {
      const a: Announcement = { ...action.announcement, id: `AN-${state.seq}`, createdAt: action.now, createdBy: action.actor.name };
      let next: DemoState = { ...state, seq: state.seq + 1, announcements: [a, ...state.announcements] };
      next = audit(next, action.now, action.actor, { action: "announcement.published", target: a.title, destinationId: a.destinationId, next: `Visible to ${a.audience} until expiry` });
      return log(next, { at: action.now, kind: "admin", text: `Announcement published: ${a.title}` });
    }

    case "WITHDRAW_ANNOUNCEMENT": {
      const a = state.announcements.find((x) => x.id === action.id);
      if (!a || a.withdrawnAt) return state;
      let next: DemoState = {
        ...state,
        announcements: state.announcements.map((x) => (x.id === a.id ? { ...x, withdrawnAt: action.now, withdrawnBy: action.actor.name } : x)),
      };
      next = audit(next, action.now, action.actor, { action: "announcement.withdrawn", target: a.title, destinationId: a.destinationId, prev: "Published", next: "Withdrawn" });
      return next;
    }

    case "ADD_EXCEPTION": {
      const e: StudentException = {
        ...action.exception,
        id: `EX-${state.seq}`,
        authorizedBy: action.actor.name,
        createdAt: action.now,
        history: [{ at: action.now, by: action.actor.name, action: "Created", note: action.exception.reason }],
      };
      let next: DemoState = { ...state, seq: state.seq + 1, exceptions: [e, ...state.exceptions] };
      next = audit(next, action.now, action.actor, {
        action: "exception.created",
        target: `${studentName(e.studentId)} · ${e.kind}`,
        studentId: e.studentId,
        next: e.kind,
        reason: e.reason,
      });
      return next;
    }

    case "REVOKE_EXCEPTION": {
      const e = state.exceptions.find((x) => x.id === action.id);
      if (!e || e.revokedAt) return state;
      let next: DemoState = {
        ...state,
        exceptions: state.exceptions.map((x) =>
          x.id === e.id ? { ...x, revokedAt: action.now, revokedBy: action.actor.name, history: [...x.history, { at: action.now, by: action.actor.name, action: "Revoked", note: action.note }] } : x,
        ),
      };
      next = audit(next, action.now, action.actor, { action: "exception.revoked", target: `${studentName(e.studentId)} · ${e.kind}`, studentId: e.studentId, prev: "Active", next: "Revoked", reason: action.note });
      return next;
    }

    case "REVIEW_EXCEPTION": {
      const e = state.exceptions.find((x) => x.id === action.id);
      if (!e) return state;
      return {
        ...state,
        exceptions: state.exceptions.map((x) =>
          x.id === e.id
            ? { ...x, reviewAt: action.reviewAt ?? x.reviewAt, history: [...x.history, { at: action.now, by: action.actor.name, action: "Reviewed", note: action.note }] }
            : x,
        ),
      };
    }

    case "SET_COVERAGE": {
      const t = getTeacher(action.teacherId);
      const prev = state.coverage.find((c) => c.teacherId === action.teacherId);
      const coverage = [...state.coverage.filter((c) => c.teacherId !== action.teacherId), { teacherId: action.teacherId, substitute: action.substitute, since: action.now, assignedBy: action.actor.name, reason: action.reason }];
      let next: DemoState = {
        ...state,
        coverage,
        // Pending approvals transfer to the substitute; active passes are preserved as they are.
        passes: state.passes.map((p) => (p.teacherId === action.teacherId && p.status === "pending" ? { ...p, coveredBy: action.substitute } : p)),
      };
      next = audit(next, action.now, action.actor, {
        action: "coverage.changed",
        target: `${t.room} · ${t.displayName}'s class`,
        prev: prev ? `${prev.substitute} (substitute)` : t.displayName,
        next: `${action.substitute} (substitute)`,
        reason: action.reason,
      });
      return log(next, { at: action.now, kind: "admin", text: `${action.substitute} is now covering ${t.displayName}'s class (${t.room})` });
    }

    case "END_COVERAGE": {
      const c = state.coverage.find((x) => x.teacherId === action.teacherId);
      if (!c) return state;
      const t = getTeacher(action.teacherId);
      let next: DemoState = {
        ...state,
        coverage: state.coverage.filter((x) => x.teacherId !== action.teacherId),
        passes: state.passes.map((p) => (p.teacherId === action.teacherId && p.status === "pending" ? { ...p, coveredBy: undefined } : p)),
      };
      next = audit(next, action.now, action.actor, { action: "coverage.changed", target: `${t.room} · ${t.displayName}'s class`, prev: `${c.substitute} (substitute)`, next: t.displayName, reason: "Coverage ended" });
      return log(next, { at: action.now, kind: "admin", text: `${t.displayName} resumed supervision of ${t.room}` });
    }

    case "MARK_READ": {
      const current = new Set(state.notifRead[action.role]);
      const before = current.size;
      for (const id of action.ids) current.add(id);
      if (current.size === before) return state;
      return { ...state, notifRead: { ...state.notifRead, [action.role]: [...current].slice(-600) } };
    }

    case "CHAT_SEND": {
      const text = action.text.trim().slice(0, 500);
      if (!text) return state;
      const msg = { id: `CH-${state.seq}`, at: action.now, author: action.author, authorRole: action.authorRole, text, simulated: action.simulated };
      return { ...state, seq: state.seq + 1, chat: [...state.chat, msg].slice(-300) };
    }

    case "CHAT_READ":
      return action.at <= state.chatReadAt[action.role] ? state : { ...state, chatReadAt: { ...state.chatReadAt, [action.role]: action.at } };

    case "SECURE_START": {
      if (state.secure) return state;
      const { now, actor, drill, note } = action;
      const what = drill ? "Emergency Secure Mode (drill)" : "Emergency Secure Mode";
      let next: DemoState = { ...state, secure: { since: now, by: actor.name, drill, note } };
      next = audit(next, now, actor, { action: "secure.started", target: what, next: "On. New routine passes and automatic approval are paused.", reason: note });
      return log(next, { at: now, kind: "admin", text: `${actor.name} started ${what}` });
    }

    case "SECURE_END": {
      if (!state.secure) return state;
      const { now, actor, note } = action;
      const what = state.secure.drill ? "Emergency Secure Mode (drill)" : "Emergency Secure Mode";
      const mins = Math.max(1, Math.round((now - state.secure.since) / MIN));
      let next: DemoState = { ...state, secure: undefined };
      next = audit(next, now, actor, { action: "secure.ended", target: what, prev: `On for ${mins} min`, next: "Off", reason: note });
      return log(next, { at: now, kind: "admin", text: `${actor.name} ended ${what}` });
    }

    case "CHECK_AREA": {
      const { now, actor, areaId, name } = action;
      const checks = { ...state.checks, [areaId]: { at: now, by: actor.name, role: actor.role } };
      const next = audit({ ...state, checks }, now, actor, { action: "area.checked", target: name, next: "Went there, looked, found nobody. Counts for 10 minutes or until something is noticed there." });
      return log(next, { at: now, kind: "admin", text: `${actor.name} checked ${name} and found nobody` });
    }

    case "SOMEONE_THERE": {
      const { now, actor, areaId, name } = action;
      const before = state.checks?.[areaId];
      const ended = { at: now, by: actor.name, why: `${actor.name} saw someone there at ${formatClock(now)}`, someone: true };
      const checks = { ...state.checks, [areaId]: before && !before.ended ? { ...before, ended } : { at: now, by: actor.name, role: actor.role, ended } };
      const next = audit({ ...state, checks }, now, actor, { action: "area.someone", target: name, next: "Someone is there" });
      return log(next, { at: now, kind: "admin", text: `${actor.name} saw someone in ${name}` });
    }

    case "END_CHECK": {
      const c = state.checks?.[action.areaId];
      if (!c || c.ended) return state;
      return { ...state, checks: { ...state.checks, [action.areaId]: { ...c, ended: { at: action.now, by: SYSTEM.name, why: action.why } } } };
    }

    case "FORGET_CHECKS":
      return { ...state, checks: Object.fromEntries(Object.entries(state.checks ?? {}).filter(([, c]) => c.at >= action.before || (c.ended?.at ?? 0) >= action.before)) };

    case "AUDIT":
      return audit(state, action.now, action.actor, action.entry);

    case "LOG":
      return log(state, action.event);

    case "VISIT":
      return state.visited.includes(action.key) ? state : { ...state, visited: [...state.visited, action.key] };

    case "REPLACE":
      return action.state;
  }
}

/* ---------------------------------- Tick --------------------------------- */

function tick(state: DemoState, now: number): DemoState {
  let next = state;
  const s = state.settings;
  const expiryMs = s.pendingExpiryMinutes * MIN;

  for (const pass of state.passes) {
    if (pass.status === "pending") {
      const current = next.passes.find((p) => p.id === pass.id)!;
      // Simulated students answer a teacher's question after a few seconds.
      if (current.info && !current.info.answer) {
        if (current.autoAnswerAt && now >= current.autoAnswerAt) {
          next = reducer(next, { type: "ANSWER_INFO", now, passId: pass.id, answer: "I'll be quick — I finished the warm-up.", autoDecideAt: now + 6000 });
          continue;
        }
        if (now - current.info.askedAt >= expiryMs) next = expire(next, current, now);
        continue;
      }
      if (current.autoDecideAt && now >= current.autoDecideAt) {
        const policy = resolvePolicy(next, current.studentId, current.destinationId, now, { excludePassId: current.id });
        const blocks = [...policy.requestBlocks.filter(isClosureBlock), ...policy.approvalBlocks];
        if (!current.simOutcome || current.info) {
          // The simulated teacher follows the policy engine: it never approves over a limit.
          const actor = teacherActor(current.teacherId, true);
          next = decide(next, current, blocks.length === 0, "simulated-teacher", actor, now, blocks.length ? blockToDenial(blocks[0]) : undefined);
        } else {
          const approve = current.simOutcome !== "deny" && blocks.length === 0;
          const reason = approve ? undefined : blocks.length ? blockToDenial(blocks[0]) : "Please wait until after the lesson";
          next = decide(next, current, approve, "teacher", teacherActor(current.teacherId), now, reason);
        }
        continue;
      }
      // Somebody has to answer an urgent request in an emergency. It doesn't quietly run out.
      if (current.urgent && next.secure) continue;
      const base = current.info?.answeredAt ?? current.requestedAt;
      if (now - base >= expiryMs) next = expire(next, current, now);
      continue;
    }

    if (pass.status === "active") {
      const current = next.passes.find((p) => p.id === pass.id)!;
      next = escalate(next, current, now);
      continue;
    }

    if (pass.status === "returned" && pass.returnVerified === false && pass.endedAt && now - pass.endedAt >= s.escalation.returnConfirmMin * MIN) {
      const key = `return:${pass.id}`;
      if (!next.alerts.some((a) => a.key === key)) {
        next = upsertAlert(
          next,
          {
            key,
            type: "return-unconfirmed",
            severity: "info",
            scope: "class",
            passId: pass.id,
            teacherId: pass.teacherId,
            destinationId: pass.destinationId,
            source: "pass-records",
            title: "Return not confirmed",
            detail: `${who(pass)}'s return to class has not been confirmed.`,
            why: `${who(pass)} tapped "I'm back" from ${where(pass).replace(/^./, (c) => c.toLowerCase())}, but the teacher hasn't confirmed it after ${s.escalation.returnConfirmMin} minutes. This is a record-keeping step, not a sign of misconduct.`,
          },
          now,
          `Self-reported return not confirmed after ${s.escalation.returnConfirmMin} min`,
        );
      }
    }
  }

  // Temporary closures end on schedule.
  for (const [id, p] of Object.entries(next.settings.policies)) {
    if (p.status !== "available" && p.statusUntil && now >= p.statusUntil) {
      next = reducer(next, { type: "UPDATE_POLICY", now, destinationId: id, patch: { status: "available" }, actor: SYSTEM, reason: "Scheduled reopening" });
    }
  }

  // Pass-limit capacity alerts for every destination.
  for (const [id, p] of Object.entries(next.settings.policies)) {
    const count = next.passes.filter((x) => x.status === "active" && x.destinationId === id).length;
    const key = `passcap:${id}`;
    if (p.enabled && p.status === "available" && count >= p.maxConcurrent) {
      next = upsertAlert(
        next,
        {
          key,
          type: "capacity",
          severity: "warning",
          scope: "admin",
          destinationId: id,
          source: "pass-records",
          title: `${getDestination(id).name} at its pass limit`,
          detail: `${count} of ${p.maxConcurrent} passes in use. New requests wait until one ends.`,
          why: `This destination allows ${p.maxConcurrent} students out at once. Staff can approve with an override if it's urgent.`,
        },
        now,
        "Pass limit reached",
      );
    } else if (count < p.maxConcurrent) {
      next = resolveAlertKey(next, key, now, "Passes available again");
    }
  }
  return next;
}

function expire(state: DemoState, pass: Pass, now: number): DemoState {
  const next = updatePass(state, pass.id, (p) => ({ ...p, status: "expired", decidedAt: now, decidedBy: "system", autoDecideAt: undefined, autoAnswerAt: undefined }));
  return log(next, { at: now, kind: "expired", passId: pass.id, text: `${who(pass)}'s request for ${where(pass)} expired without a response` });
}

function escalate(state: DemoState, pass: Pass, now: number): DemoState {
  let next = state;
  const settings = state.settings;
  if (!pass.overdueLogged && pass.startedAt && now - pass.startedAt > (passLimitMin(pass, settings) + settings.escalation.overdueGraceMin) * MIN) {
    next = updatePass(next, pass.id, (p) => ({ ...p, overdueLogged: true }));
    next = log(next, { at: now, kind: "overdue", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} is overdue` });
  }
  if (pass.escalation?.hold || !pass.startedAt) return next;

  const stage = stageFor(pass, now, settings);
  const prevStage = pass.escalation?.stage ?? "active";
  if (STAGE_RANK[stage] <= STAGE_RANK[prevStage]) return next;

  const t = thresholds(passLimitMin(pass, settings), settings.escalation);
  const at = (min: number) => Math.min(now, pass.startedAt! + min * MIN);
  const esc = { ...(pass.escalation ?? { stage: "active" as const }) };
  if (STAGE_RANK[stage] >= 1 && !esc.approachingAt) esc.approachingAt = at(t.reminder);
  if (STAGE_RANK[stage] >= 2 && !esc.overdueAt) esc.overdueAt = at(t.overdue);
  if (STAGE_RANK[stage] >= 3 && !esc.unresolvedAt) esc.unresolvedAt = at(t.unresolved);
  esc.stage = stage;
  next = updatePass(next, pass.id, (p) => ({ ...p, escalation: esc }));

  if (stage === "approaching") return next; // reminder notification only (derived), no alert record

  const history: OpsAlert["history"] = [];
  if (esc.approachingAt && STAGE_RANK[prevStage] < 1) history.push({ at: esc.approachingAt, by: SYSTEM.name, action: "Approaching time limit — reminder sent to teacher" });
  if (stage === "unresolved" && esc.overdueAt && STAGE_RANK[prevStage] < 2) history.push({ at: esc.overdueAt, by: SYSTEM.name, action: "Overdue — teacher notified" });
  const elapsed = Math.round((now - pass.startedAt) / MIN);
  next = upsertAlert(
    next,
    {
      key: `pass:${pass.id}`,
      type: stage === "unresolved" ? "pass-unresolved" : "pass-overdue",
      severity: stage === "unresolved" ? "critical" : "warning",
      scope: "class",
      passId: pass.id,
      teacherId: pass.teacherId,
      destinationId: pass.destinationId,
      source: "pass-records",
      title: stage === "unresolved" ? "Overdue pass — still open" : "Overdue pass",
      detail: `${who(pass)}'s ${kindWord(pass)} pass is ${Math.max(1, elapsed - passLimitMin(pass, settings))} minutes overdue.`,
      why: `The pass started at ${new Date(pass.startedAt).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" })} with a ${passLimitMin(pass, settings)}-minute limit and hasn't ended. Elapsed time alone does not show where a student is or indicate misconduct.`,
    },
    now,
    stage === "unresolved" ? "Unresolved — escalated to authorized administrators" : "Overdue — teacher notified",
    history,
  );
  if (stage === "unresolved") {
    next = log(next, { at: now, kind: "escalation", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} escalated as unresolved` });
  }
  return next;
}

/* -------------------------------- Exports -------------------------------- */

export const facilityName = (id: Parameters<typeof getFacility>[0]) => getFacility(id).name;
export type { AuditAction };
