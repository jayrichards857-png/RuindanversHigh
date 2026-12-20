import { passLimitMin } from "./policy";
import { getDestination } from "./school";
import type { CongestionLevel, DemoState, Pass, Settings } from "./types";

const MIN = 60_000;

export function policyFor(settings: Settings, destinationId: string) {
  return settings.policies[destinationId];
}

export function elapsedMs(pass: Pass, now: number): number {
  if (!pass.startedAt) return 0;
  const end = pass.endedAt ?? now;
  return Math.max(0, end - pass.startedAt);
}

/** The pass's own limit (fixed at approval, plus any extensions). */
export function limitMs(pass: Pass, settings: Settings): number {
  return passLimitMin(pass, settings) * MIN;
}

export function isOverdue(pass: Pass, now: number, settings: Settings): boolean {
  return pass.status === "active" && elapsedMs(pass, now) > limitMs(pass, settings) + settings.escalation.overdueGraceMin * MIN;
}

/** Student ended the pass themself and the teacher has not confirmed it yet. */
export function isUnverified(pass: Pass): boolean {
  return pass.status === "returned" && pass.returnVerified === false;
}

export function activePasses(state: DemoState): Pass[] {
  return state.passes.filter((p) => p.status === "active");
}

export function pendingPasses(state: DemoState): Pass[] {
  return state.passes.filter((p) => p.status === "pending");
}

export function passesToday(state: DemoState, now: number): Pass[] {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return state.passes.filter((p) => p.requestedAt >= start.getTime() && p.requestedAt <= now);
}

/** Active passes school-wide to one destination. */
export function activeAt(state: DemoState, destinationId: string): number {
  return state.passes.filter((p) => p.status === "active" && p.destinationId === destinationId).length;
}

export function classActiveCount(state: DemoState, teacherId: string): number {
  return state.passes.filter((p) => p.status === "active" && p.teacherId === teacherId).length;
}

export function currentPassFor(state: DemoState, studentId: string): Pass | undefined {
  return state.passes.find((p) => p.studentId === studentId && (p.status === "active" || p.status === "pending"));
}

export function latestPassFor(state: DemoState, studentId: string): Pass | undefined {
  let best: Pass | undefined;
  for (const p of state.passes) {
    if (p.studentId !== studentId) continue;
    if (!best || p.requestedAt > best.requestedAt) best = p;
  }
  return best;
}

export function congestionLevel(occupancy: number, capacity: number, settings: Settings): CongestionLevel {
  const util = capacity > 0 ? (occupancy / capacity) * 100 : 0;
  if (util >= settings.congestedThresholdPct) return "congested";
  if (util >= settings.busyThresholdPct) return "busy";
  return "normal";
}

export function destinationLabel(pass: Pass): string {
  return getDestination(pass.destinationId).name;
}

export type PassDisplayStatus = "pending" | "active" | "overdue" | "returned" | "unverified" | "denied" | "expired" | "cancelled";

export function displayStatus(pass: Pass, now: number, settings: Settings): PassDisplayStatus {
  if (pass.status === "active") return isOverdue(pass, now, settings) ? "overdue" : "active";
  if (isUnverified(pass)) return "unverified";
  return pass.status;
}

/**
 * Short code shown on a live digital pass. Staff type it into "Check a pass" to
 * confirm the pass is real and active, which catches screenshots of old passes.
 * Derived from the pass id and start time, so it changes with every pass.
 */
export function passCode(pass: Pick<Pass, "id" | "startedAt" | "requestedAt">): string {
  const seed = `${pass.id}:${pass.startedAt ?? pass.requestedAt}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return String((h >>> 0) % 9000 + 1000);
}
