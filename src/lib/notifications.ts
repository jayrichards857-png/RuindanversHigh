/**
 * Role-aware notifications, derived from the shared demo state so every role
 * sees the same facts. Read state is stored per role in DemoState.notifRead.
 */
import { STAGE_RANK, passLimitMin, stageFor } from "./policy";
import { HALLWAY_SENSORS, PERSONA, getDestination, getTeacher, studentName } from "./school";
import type { AuditEntry, DemoState, OpsAlert, Role, View } from "./types";

const MIN = 60_000;

export type NotifCategory = "approvals" | "time" | "returns" | "availability" | "activity" | "chat" | "policy" | "system" | "announcements" | "passes";

export const NOTIF_CATEGORY_LABEL: Record<NotifCategory, string> = {
  approvals: "Approvals",
  time: "Time limits",
  returns: "Returns",
  availability: "Closures & congestion",
  activity: "AI activity alerts",
  chat: "Teacher Chat",
  policy: "Policy changes",
  system: "System",
  announcements: "Announcements",
  passes: "My passes",
};

export interface Notification {
  id: string;
  category: NotifCategory;
  severity: "info" | "warning" | "critical" | "success";
  title: string;
  detail: string;
  at: number;
  view?: View;
  passId?: string;
  alertId?: string;
}

export const ROLE_CATEGORIES: Record<Role, NotifCategory[]> = {
  student: ["passes", "availability", "announcements", "policy"],
  teacher: ["approvals", "time", "returns", "availability", "activity", "chat", "policy", "announcements", "system"],
  monitor: ["availability", "announcements"],
  admin: ["approvals", "time", "returns", "availability", "activity", "chat", "policy", "system", "announcements"],
};

const POLICY_ACTIONS: AuditEntry["action"][] = ["policy.changed", "destination.updated", "schedule.changed", "permissions.changed", "coverage.changed"];

function alertCategory(a: OpsAlert): NotifCategory {
  if (a.type === "pass-overdue" || a.type === "pass-unresolved") return "time";
  if (a.type === "return-unconfirmed") return "returns";
  if (a.type === "staff-report") return "activity";
  if (a.type === "closure" || a.type === "capacity" || a.type === "bathroom-activity") return "availability";
  if (a.type === "hallway-activity" || a.type === "movement-pattern" || a.type === "pass-demand" || a.type === "pass-discrepancy" || a.type === "area-lingering") return "activity";
  return "system";
}

export function buildNotifications(
  state: DemoState,
  role: Role,
  now: number,
): Notification[] {
  const out: Notification[] = [];
  const dayAgo = now - 24 * 60 * MIN;
  const s = state.settings;

  /* Announcements visible to this role */
  for (const a of state.announcements) {
    if (a.withdrawnAt || now >= a.expiresAt || a.createdAt > now) continue;
    const audienceOk = a.audience === "everyone" || (a.audience === "students" ? role === "student" || role === "admin" : role !== "student");
    if (!audienceOk) continue;
    out.push({
      id: `ann:${a.id}`,
      category: "announcements",
      severity: a.severity === "critical" ? "critical" : a.severity === "warning" ? "warning" : "info",
      title: a.title,
      detail: a.body,
      at: a.createdAt,
      view: role === "admin" ? "announcements" : role === "student" ? "guidelines" : "dashboard",
    });
  }

  /* Closures (everyone) */
  for (const [id, p] of Object.entries(s.policies)) {
    if (p.status === "available" || !p.enabled) continue;
    const entry = state.audit.find((e) => e.action === "destination.status" && e.destinationId === id);
    out.push({
      id: `closure:${id}:${entry?.id ?? "seed"}`,
      category: "availability",
      severity: "warning",
      title: `${getDestination(id).name} ${p.status === "closed" ? "closed" : "temporarily unavailable"}`,
      detail: p.statusReason ?? "Choose another destination for now.",
      at: entry?.at ?? state.dayStart,
      view: role === "admin" ? "building" : role === "student" ? "request-pass" : "dashboard",
    });
  }

  if (role === "monitor") return sortNotifs(out);

  /* Policy and configuration changes in the last day */
  for (const e of state.audit) {
    if (e.at < dayAgo) break;
    if (!POLICY_ACTIONS.includes(e.action)) continue;
    if (role === "student" && e.action !== "destination.updated" && e.action !== "schedule.changed") continue;
    if (role === "teacher" && e.action === "permissions.changed") continue;
    out.push({
      id: `policy:${e.id}`,
      category: "policy",
      severity: "info",
      title: e.action === "coverage.changed" ? `Coverage changed: ${e.target}` : `Policy updated: ${e.target}`,
      detail: [e.prev && e.next ? `${e.prev} → ${e.next}` : e.next, e.reason].filter(Boolean).join(" · ") || `Changed by ${e.actor}`,
      at: e.at,
      view: role === "admin" ? "audit-log" : role === "student" ? "guidelines" : "my-class",
    });
  }

  if (role === "student") {
    const mine = state.passes.filter((p) => p.studentId === PERSONA.studentId);
    for (const p of mine) {
      const d = getDestination(p.destinationId).name;
      if (p.status === "pending" && p.info && !p.info.answer) {
        out.push({ id: `info:${p.id}`, category: "passes", severity: "warning", title: "Your teacher has a question", detail: p.info.question, at: p.info.askedAt, view: "dashboard" });
      }
      if (!p.decidedAt || p.decidedAt < state.sessionStart) continue;
      if (p.status === "denied") out.push({ id: `decision:${p.id}`, category: "passes", severity: "warning", title: `Request for ${d} denied`, detail: p.denialReason ?? "No reason given", at: p.decidedAt, view: "pass-history" });
      if (p.status === "expired") out.push({ id: `decision:${p.id}`, category: "passes", severity: "info", title: `Request for ${d} expired`, detail: "No one responded in time. You can send a new request.", at: p.decidedAt, view: "pass-history" });
      if (p.startedAt && (p.status === "active" || p.status === "returned"))
        out.push({ id: `decision:${p.id}`, category: "passes", severity: "success", title: `Pass to ${d} approved`, detail: `Approved by ${p.decidedByName ?? "your teacher"} · ${passLimitMin(p, s)}-minute limit`, at: p.decidedAt, view: "dashboard" });
      if (p.status === "active") {
        const stage = stageFor(p, now, s);
        if (STAGE_RANK[stage] >= 1)
          out.push({
            id: `time:${p.id}`,
            category: "passes",
            severity: STAGE_RANK[stage] >= 2 ? "warning" : "info",
            title: STAGE_RANK[stage] >= 2 ? "Your pass time is up" : "A few minutes left on your pass",
            detail: STAGE_RANK[stage] >= 2 ? "Please head back to class, or tap “I’m back” if you already are." : `Your ${passLimitMin(p, s)}-minute pass is nearly over.`,
            at: p.escalation?.approachingAt ?? now,
            view: "dashboard",
          });
      }
      if (p.status === "returned" && p.returnVerified === false)
        out.push({ id: `returned:${p.id}`, category: "passes", severity: "info", title: "Return recorded", detail: "Your teacher will confirm you are back. Nothing else to do.", at: p.endedAt ?? now, view: "pass-history" });
    }
    return sortNotifs(out);
  }

  /* Staff */
  const classOnly = role === "teacher";
  const classPasses = state.passes.filter((p) => !classOnly || p.teacherId === PERSONA.teacherId);

  for (const p of classPasses) {
    const who = studentName(p.studentId);
    const d = getDestination(p.destinationId).name;
    if (p.status === "pending") {
      const waiting = now - (p.info?.answeredAt ?? p.requestedAt);
      if (classOnly || waiting > 3 * MIN) {
        out.push({
          id: `pending:${p.id}${p.info?.answeredAt ? ":answered" : ""}`,
          category: "approvals",
          severity: "info",
          title: p.info?.answer ? `${who} answered your question` : classOnly ? `${who} requested ${d}` : `Request waiting ${Math.round(waiting / MIN)} min: ${who}`,
          detail: p.info?.answer ? `“${p.info.answer}” · ${d}` : `${p.reason}${p.note ? ` · “${p.note}”` : ""}`,
          at: p.info?.answeredAt ?? p.requestedAt,
          view: classOnly ? "dashboard" : "active-passes",
          passId: p.id,
        });
      }
    }
    if (p.status === "active" && classOnly && !p.escalation?.hold && stageFor(p, now, s) === "approaching") {
      out.push({
        id: `approaching:${p.id}`,
        category: "time",
        severity: "info",
        title: `${who} is approaching the time limit`,
        detail: `${d} · ${passLimitMin(p, s)}-minute limit`,
        at: p.escalation?.approachingAt ?? now,
        view: "attention",
        passId: p.id,
      });
    }
    if (p.status === "returned" && p.returnVerified === false && classOnly) {
      out.push({ id: `return:${p.id}`, category: "returns", severity: "info", title: `Confirm ${who} is back`, detail: `Reported back from ${d}`, at: p.endedAt ?? now, view: "attention", passId: p.id });
    }
    if (p.status === "active" && p.urgent && p.startedAt && now - p.startedAt < 60 * MIN) {
      out.push({ id: `urgent:${p.id}`, category: "approvals", severity: "warning", title: `${who} used urgent access`, detail: `${d} · started immediately${p.note ? ` · “${p.note}”` : ""}`, at: p.startedAt, view: classOnly ? "dashboard" : "active-passes", passId: p.id });
    }
  }

  for (const a of state.alerts) {
    if (a.status === "resolved") continue;
    if (classOnly) {
      if (a.scope !== "class" || a.teacherId !== PERSONA.teacherId) {
        // Teachers also hear about busy bathrooms and anonymous activity on their own floor.
        const myFloor = getTeacher(PERSONA.teacherId).floor;
        const floorAlert =
          (a.type === "bathroom-activity" && a.facilityId && getDestination(a.facilityId).floor === myFloor) ||
          ((a.type === "hallway-activity" || a.type === "movement-pattern") && HALLWAY_SENSORS.find((z) => z.id === a.sensorId)?.floor === myFloor);
        if (!floorAlert) continue;
      }
      if (a.type === "return-unconfirmed") continue; // covered by the immediate return notification
    } else if (a.scope === "class" && a.type !== "pass-unresolved") {
      continue; // administrators are escalated to at the unresolved stage
    }
    out.push({
      id: `alert:${a.id}:${a.type}`,
      category: alertCategory(a),
      severity: a.severity === "critical" ? "critical" : a.severity === "warning" ? "warning" : "info",
      title: a.title,
      detail: a.detail,
      at: a.updatedAt,
      view: classOnly ? (a.scope === "class" ? "attention" : "dashboard") : "alerts",
      passId: a.passId,
      alertId: a.id,
    });
  }

  /* Teacher Chat: the latest messages from other staff */
  const me = role === "admin" ? PERSONA.admin.short : getTeacher(PERSONA.teacherId).displayName;
  const others = state.chat.filter((m) => m.author !== me && now - m.at < 3 * 60 * MIN && m.at <= now);
  for (const m of others.slice(-6)) {
    out.push({ id: `chat:${m.id}`, category: "chat", severity: "info", title: `${m.author} in Teacher Chat`, detail: m.text, at: m.at, view: "chat" });
  }
  return sortNotifs(out);
}

const SEV_RANK = { critical: 0, warning: 1, info: 2, success: 3 };

function sortNotifs(list: Notification[]) {
  const seen = new Set<string>();
  return list
    .filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)))
    .sort((a, b) => b.at - a.at || SEV_RANK[a.severity] - SEV_RANK[b.severity])
    .slice(0, 80);
}
