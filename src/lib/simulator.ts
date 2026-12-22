/**
 * Policy simulator (estimates only).
 *
 * Bathroom pass slots are modelled as an M/M/c queue per floor: requests
 * arrive at the historical rate, each pass holds a slot for the historical
 * mean pass duration, and c is the maximum simultaneous passes. This is a
 * planning approximation, not a prediction: real arrivals are burstier.
 */
import { BLOCKS, KIND_LIMIT, type ReportDay } from "./analytics";
import { resolvePolicy } from "./policy";
import { BATHROOM_IDS, FACILITIES } from "./school";
import type { BellPeriod, DemoState, DestinationPolicy, FacilityId, Settings } from "./types";

export interface Proposal {
  bathMax: number;
  bathLimit: number;
  bathApproval: DestinationPolicy["approval"];
  classLimit: number;
}

export interface SimResult {
  requestsPerDay: number;
  waitingRequestsPerDay: number;
  peakWaitMin: number;
  peakSlotsInUse: number;
  overduePerDay: number;
  teacherDecisionsPerDay: number;
  overridesPerDay: number;
  teacherMinutesPerDay: number;
  pendingBlocked: number;
  pendingTotal: number;
}

/** Probability that an arrival waits in an M/M/c queue with offered load a. */
export function erlangC(c: number, a: number): number {
  if (c <= 0) return 1;
  if (a >= c) return 1;
  let term = 1;
  let sum = 1;
  for (let k = 1; k < c; k++) {
    term *= a / k;
    sum += term;
  }
  const last = (term * a) / c;
  const pc = last * (c / (c - a));
  return pc / (sum + pc);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function currentProposal(settings: Settings): Proposal {
  const b = settings.policies["b1-boys"];
  return { bathMax: b.maxConcurrent, bathLimit: b.timeLimitMin, bathApproval: b.approval, classLimit: settings.classPassLimit };
}

/** `periods` are the class periods the history is counted by. */
export function simulate(state: DemoState, history: ReportDay[], p: Proposal, now: number, periods: BellPeriod[] = BLOCKS): SimResult {
  const days = history.length || 1;
  const bathPerDay = mean(history.map((d) => d.passesByKind.bathroom));
  const allPerDay = mean(history.map((d) => d.passes));
  const durations = history.flatMap((d) => d.durations.filter((x) => x.kind === "bathroom").map((x) => x.minutes));
  const S = Math.max(1, mean(durations));
  const schoolMinutes = periods.reduce((a, b) => a + (b.end - b.start), 0);
  // peak factor: busiest block rate relative to the day average
  const byBlock = periods.map((b, i) => mean(history.map((d) => d.passesByBlock[i])) / (b.end - b.start));
  const avgRate = allPerDay / schoolMinutes;
  const peakFactor = avgRate > 0 ? Math.max(...byBlock) / avgRate : 1.5;

  // How bathroom passes were really spread over the bathrooms.
  const weights = FACILITIES.map((f) => history.reduce((a, d) => a + (d.passesByDest[f.id] ?? []).reduce((x, y) => x + y, 0), 0));
  const wsum = Math.max(1, weights.reduce((a, b) => a + b, 0));
  let waiting = 0;
  let peakWait = 0;
  let peakSlots = 0;
  FACILITIES.forEach((f, i) => {
    const share = weights[i] / wsum;
    const lamAvg = (bathPerDay * share) / schoolMinutes;
    const lamPeak = lamAvg * peakFactor;
    const aAvg = lamAvg * S;
    const aPeak = lamPeak * S;
    const c = p.bathMax;
    // Waiting share: blend of typical and peak periods (peaks are about a third of the day).
    const pw = 0.67 * erlangC(c, aAvg) + 0.33 * erlangC(c, aPeak);
    waiting += pw * bathPerDay * share;
    const wq = aPeak >= c ? 15 : (erlangC(c, aPeak) * S) / (c - aPeak);
    peakWait = Math.max(peakWait, Math.min(15, wq));
    peakSlots = Math.max(peakSlots, Math.min(c, aPeak));
  });

  const overShare = durations.length ? durations.filter((m) => m > p.bathLimit).length / durations.length : 0;
  const otherOver = history.reduce((a, d) => a + d.durations.filter((x) => x.kind !== "bathroom" && x.minutes > (state.settings.policies[x.dest]?.timeLimitMin ?? KIND_LIMIT[x.kind])).length, 0) / days;
  const overduePerDay = overShare * bathPerDay + otherOver;

  // Teacher workload: decisions on routine requests, overrides at capacity, and overdue check-ins.
  const lunch = periods.findIndex((b) => b.kind === "lunch");
  const lunchShare = mean(history.map((d) => (d.passesByBlock[lunch] ?? 0) / Math.max(1, d.passes)));
  const autoShare = p.bathApproval === "auto" ? (bathPerDay / Math.max(1, allPerDay)) * (1 - lunchShare) : 0;
  const decisions = allPerDay * (1 - lunchShare) * (1 - autoShare / Math.max(0.0001, 1 - lunchShare));
  const classPressure = Math.max(0, 3 - p.classLimit) * 0.04 * allPerDay;
  const overrides = waiting * 0.25 + classPressure * 0.3;
  const teacherMinutes = decisions * 0.2 + overrides * 0.75 + overduePerDay * 1.5;

  // Pending requests right now, re-checked against the proposed policy.
  const proposedState: DemoState = {
    ...state,
    settings: {
      ...state.settings,
      classPassLimit: p.classLimit,
      policies: Object.fromEntries(
        Object.entries(state.settings.policies).map(([id, pol]) => [id, BATHROOM_IDS.includes(id as FacilityId) ? { ...pol, maxConcurrent: p.bathMax, timeLimitMin: p.bathLimit, approval: p.bathApproval } : pol]),
      ),
    },
  };
  const pending = state.passes.filter((x) => x.status === "pending");
  const pendingBlocked = pending.filter((x) => resolvePolicy(proposedState, x.studentId, x.destinationId, now, { excludePassId: x.id }).approvalBlocks.length > 0).length;

  return {
    requestsPerDay: allPerDay,
    waitingRequestsPerDay: waiting,
    peakWaitMin: peakWait,
    peakSlotsInUse: peakSlots,
    overduePerDay,
    teacherDecisionsPerDay: Math.max(0, decisions),
    overridesPerDay: overrides,
    teacherMinutesPerDay: teacherMinutes,
    pendingBlocked,
    pendingTotal: pending.length,
  };
}
