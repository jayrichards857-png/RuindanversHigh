/**
 * No student has a bathroom-visit history. While a bathroom pass is out, staff
 * need to see whose it is. Shortly after it ends, every screen drops the
 * student from it. A day later the database does too
 * (src/server/bathroom-privacy.ts). What stays is a pass without a person:
 * which bathroom, when, and for how long.
 */
import { getDestination } from "./school";
import type { AuditEntry, DemoState, Pass } from "./types";

/** Long enough for a hall monitor or teacher to still check a pass that just ended. */
export const SHOWN_AFTER_MS = 15 * 60_000;
/** Kept for a day, because daily limits count today's passes. */
export const KEPT_AFTER_MS = 24 * 60 * 60_000;

export const isBathroom = (destinationId: string) => getDestination(destinationId)?.kind === "bathroom";

const over = (p: Pass) => p.status !== "active" && p.status !== "pending" && !(p.status === "returned" && p.returnVerified === false);
export const passEnd = (p: Pass) => p.endedAt ?? p.decidedAt ?? p.requestedAt;

/** What is left of a bathroom pass once nobody needs to know whose it was. A new field is dropped until it is added here. */
export const nameless = (p: Pass): Pass => ({
  id: p.id,
  studentId: "",
  teacherId: p.teacherId,
  destinationId: p.destinationId,
  reason: "",
  status: p.status,
  requestedAt: p.requestedAt,
  decidedAt: p.decidedAt,
  decidedBy: p.decidedBy,
  startedAt: p.startedAt,
  endedAt: p.endedAt,
  endedBy: p.endedBy,
  returnVerified: p.returnVerified,
  limitMin: p.limitMin,
});

export const forgotten = (p: Pass, now: number) => over(p) && isBathroom(p.destinationId) && now - passEnd(p) > SHOWN_AFTER_MS;

const plain = (e: AuditEntry): AuditEntry => (e.studentId && e.destinationId && isBathroom(e.destinationId) ? { ...e, target: `${e.target.split(" · ")[0]} · Bathroom`, studentId: undefined, destinationId: undefined } : e);

/**
 * The school as screens may show it. `keep` is the one student who may still
 * see their own passes of today (their phone counts them against the daily limit).
 */
export function withoutBathroomVisits(state: DemoState, now: number, keep?: string): DemoState {
  const today = new Date(now).setUTCHours(0, 0, 0, 0);
  const gone = new Set<string>();
  const hiddenToday: Record<string, number> = {};
  const passes = state.passes.map((p) => {
    if (!p.studentId || !forgotten(p, now)) return p;
    if (keep && p.studentId === keep && p.requestedAt >= today) return p;
    gone.add(p.id);
    if (p.startedAt && p.startedAt >= today && !p.urgent && !p.accommodation) hiddenToday[p.studentId] = (hiddenToday[p.studentId] ?? 0) + 1;
    return nameless(p);
  });
  if (!gone.size) return { ...state, audit: state.audit.map(plain) };
  return {
    ...state,
    passes,
    hiddenToday,
    activity: state.activity.filter((e) => !e.passId || !gone.has(e.passId)),
    alerts: state.alerts.filter((a) => !a.passId || !gone.has(a.passId)),
    audit: state.audit.map(plain),
  };
}
