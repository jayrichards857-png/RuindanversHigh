import { classActiveCount, isOverdue } from "./passes";
import { getDestination, getStudent, studentName } from "./school";
import type { ActivityEvent, DecisionSource, DemoState, DestinationPolicy, Pass, Role, Settings } from "./types";

const MIN = 60_000;
const MAX_ACTIVITY = 120;

export type Action =
  | { type: "SET_ROLE"; role: Role }
  | {
      type: "REQUEST";
      now: number;
      studentId: string;
      destinationId: string;
      reason: string;
      note?: string;
      autoDecideAt?: number;
      plannedMinutes?: number;
      simOutcome?: Pass["simOutcome"];
    }
  | { type: "DECIDE"; now: number; passId: string; approve: boolean; by: DecisionSource; reason?: string }
  | { type: "CANCEL"; now: number; passId: string }
  | { type: "RETURN"; now: number; passId: string; by: "student" | "teacher" | "admin"; autoVerify?: boolean }
  | { type: "VERIFY"; now: number; passId: string; by?: "teacher" | "admin" }
  | { type: "TICK"; now: number }
  | { type: "UPDATE_SETTINGS"; patch: Partial<Settings> }
  | { type: "UPDATE_POLICY"; destinationId: string; patch: Partial<DestinationPolicy> }
  | { type: "LOG"; event: Omit<ActivityEvent, "id"> }
  | { type: "VISIT"; key: string }
  | { type: "REPLACE"; state: DemoState };

function log(state: DemoState, event: Omit<ActivityEvent, "id">): DemoState {
  const entry: ActivityEvent = { ...event, id: `A-${state.seq}` };
  return { ...state, seq: state.seq + 1, activity: [entry, ...state.activity].slice(0, MAX_ACTIVITY) };
}

function updatePass(state: DemoState, id: string, fn: (p: Pass) => Pass): DemoState {
  return { ...state, passes: state.passes.map((p) => (p.id === id ? fn(p) : p)) };
}

function who(p: Pass) {
  return studentName(p.studentId);
}

function where(p: Pass) {
  return getDestination(p.destinationId).name;
}

function decide(state: DemoState, pass: Pass, approve: boolean, by: DecisionSource, now: number, reason?: string): DemoState {
  if (pass.status !== "pending") return state;
  let next = updatePass(state, pass.id, (p) =>
    approve
      ? { ...p, status: "active", decidedAt: now, decidedBy: by, startedAt: now, autoDecideAt: undefined }
      : { ...p, status: "denied", decidedAt: now, decidedBy: by, denialReason: reason, autoDecideAt: undefined },
  );
  const suffix = by === "simulated-teacher" ? " (simulated teacher response)" : by === "admin" ? " by an administrator" : "";
  next = log(next, {
    at: now,
    kind: approve ? "approved" : "denied",
    passId: pass.id,
    text: approve ? `${who(pass)}'s pass to ${where(pass)} was approved${suffix}` : `${who(pass)}'s request for ${where(pass)} was denied${suffix}`,
  });
  return next;
}

export function reducer(state: DemoState, action: Action): DemoState {
  switch (action.type) {
    case "SET_ROLE":
      return state.role === action.role ? state : { ...state, role: action.role };

    case "REQUEST": {
      const existing = state.passes.find(
        (p) => p.studentId === action.studentId && (p.status === "pending" || p.status === "active"),
      );
      if (existing) return state;
      const pass: Pass = {
        id: `P-${1000 + state.seq}`,
        studentId: action.studentId,
        teacherId: getStudent(action.studentId).teacherId,
        destinationId: action.destinationId,
        reason: action.reason,
        note: action.note?.trim() || undefined,
        status: "pending",
        requestedAt: action.now,
        autoDecideAt: action.autoDecideAt,
        plannedMinutes: action.plannedMinutes,
        simOutcome: action.simOutcome,
      };
      const next = { ...state, seq: state.seq + 1, passes: [...state.passes, pass] };
      return log(next, { at: action.now, kind: "requested", passId: pass.id, text: `${who(pass)} requested a pass to ${where(pass)}` });
    }

    case "DECIDE": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass) return state;
      return decide(state, pass, action.approve, action.by, action.now, action.reason);
    }

    case "CANCEL": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "pending") return state;
      const next = updatePass(state, pass.id, (p) => ({ ...p, status: "cancelled", decidedAt: action.now, autoDecideAt: undefined }));
      return log(next, { at: action.now, kind: "cancelled", passId: pass.id, text: `${who(pass)} cancelled a request for ${where(pass)}` });
    }

    case "RETURN": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "active") return state;
      const verified = action.by !== "student" || !!action.autoVerify;
      const next = updatePass(state, pass.id, (p) => ({
        ...p,
        status: "returned",
        endedAt: action.now,
        endedBy: action.by,
        returnVerified: verified,
      }));
      const text =
        action.by === "student"
          ? verified
            ? `${who(pass)} returned from ${where(pass)}`
            : `${who(pass)} checked back in from ${where(pass)} — awaiting teacher confirmation`
          : `${who(pass)}'s pass to ${where(pass)} was ended by ${action.by === "admin" ? "an administrator" : "the teacher"}`;
      return log(next, { at: action.now, kind: action.by === "student" ? "returned" : "ended", passId: pass.id, text });
    }

    case "VERIFY": {
      const pass = state.passes.find((p) => p.id === action.passId);
      if (!pass || pass.status !== "returned" || pass.returnVerified) return state;
      const next = updatePass(state, pass.id, (p) => ({ ...p, returnVerified: true }));
      return log(next, { at: action.now, kind: "verified", passId: pass.id, text: `Return confirmed for ${who(pass)} (${where(pass)})` });
    }

    case "TICK": {
      const { now } = action;
      let next = state;
      const expiryMs = state.settings.pendingExpiryMinutes * MIN;
      for (const pass of state.passes) {
        if (pass.status === "pending") {
          if (pass.autoDecideAt && now >= pass.autoDecideAt) {
            if (!pass.simOutcome) {
              // The simulated teacher follows the class limit policy.
              const atLimit = classActiveCount(next, pass.teacherId) >= next.settings.classPassLimit;
              next = decide(next, pass, !atLimit, "simulated-teacher", now, atLimit ? "Too many students out of class right now" : undefined);
            } else {
              const approve = pass.simOutcome !== "deny";
              next = decide(next, pass, approve, "teacher", now, approve ? undefined : "Please wait until after the lesson");
            }
            continue;
          }
          if (now - pass.requestedAt >= expiryMs) {
            next = updatePass(next, pass.id, (p) => ({ ...p, status: "expired", decidedAt: now, decidedBy: "system", autoDecideAt: undefined }));
            next = log(next, { at: now, kind: "expired", passId: pass.id, text: `${who(pass)}'s request for ${where(pass)} expired without a response` });
          }
        } else if (pass.status === "active" && !pass.overdueLogged && isOverdue(pass, now, state.settings)) {
          next = updatePass(next, pass.id, (p) => ({ ...p, overdueLogged: true }));
          next = log(next, { at: now, kind: "overdue", passId: pass.id, text: `${who(pass)}'s pass to ${where(pass)} is overdue` });
        }
      }
      return next;
    }

    case "UPDATE_SETTINGS":
      return { ...state, settings: { ...state.settings, ...action.patch } };

    case "UPDATE_POLICY":
      return {
        ...state,
        settings: {
          ...state.settings,
          policies: {
            ...state.settings.policies,
            [action.destinationId]: { ...state.settings.policies[action.destinationId], ...action.patch },
          },
        },
      };

    case "LOG":
      return log(state, action.event);

    case "VISIT":
      return state.visited.includes(action.key) ? state : { ...state, visited: [...state.visited, action.key] };

    case "REPLACE":
      return action.state;
  }
}
