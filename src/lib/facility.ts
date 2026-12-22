/**
 * Simulated facility occupancy model.
 *
 * Nothing here connects to a camera. It models what an entrance-zone people
 * counter would report: anonymous ENTRY / EXIT line crossings and the running
 * occupancy estimate (entries − exits). No identities, images, faces or
 * biometric data exist anywhere in this model, and events are never linked
 * to students or passes.
 */
import { poisson, skewed, type Rng } from "./random";
import { demandFactor, minuteOfDay } from "./schedule";
import { DWELL_MEDIAN_MIN, type FacilityMeta } from "./school";
import type { CountEvent, FacilityState, OccupancySample, SensorFeed } from "./types";

const MIN = 60_000;
const DWELL_MEAN_MIN = DWELL_MEDIAN_MIN * Math.exp(0.4 ** 2 / 2);
const MAX_EVENTS = 60;

export interface FacilityRuntime {
  /** Scheduled exit times (school ms) for people currently inside. */
  exits: number[];
  eventSeq: number;
  /**
   * Simulation ground truth (people physically inside). A real counter never
   * knows this; it is only used to drive the model and the simulated
   * "staff walkthrough" that demonstrates manual correction.
   */
  trueOccupancy: number;
}

export function baselineOccupancy(meta: FacilityMeta, minute: number): number {
  return meta.baseRate * demandFactor(minute) * DWELL_MEAN_MIN;
}

export function expectedEntries(meta: FacilityMeta, fromMs: number, toMs: number): number {
  let total = 0;
  for (let t = fromMs; t < toMs; t += MIN) {
    total += meta.baseRate * demandFactor(minuteOfDay(t));
  }
  return total;
}

function dwell(rng: Rng): number {
  return Math.min(12, Math.max(0.7, skewed(rng, DWELL_MEDIAN_MIN, 0.4))) * MIN;
}

function minuteStart(ms: number): number {
  return ms - (ms % MIN);
}

/**
 * Advance one facility from `from` to `to` (school ms). Pure apart from the
 * runtime exit list, which is returned as a new array.
 */
export function advanceFacility(
  state: FacilityState,
  runtime: FacilityRuntime,
  meta: FacilityMeta,
  capacity: number,
  from: number,
  to: number,
  rng: Rng,
  recordEvents: boolean,
): { state: FacilityState; runtime: FacilityRuntime } {
  let exits = runtime.exits.slice();
  let seq = runtime.eventSeq;
  let trueOcc = runtime.trueOccupancy;
  let discrepancy = state.discrepancy;
  let adjustments = state.adjustments;
  let lastAdjustmentAt = state.lastAdjustmentAt;
  let occupancy = state.occupancy;
  let entriesToday = state.entriesToday;
  let exitsToday = state.exitsToday;
  const history = state.history.slice();
  const newEvents: CountEvent[] = [];

  const STEP = 5_000;
  for (let t = from; t < to; t += STEP) {
    const stepEnd = Math.min(to, t + STEP);
    const dt = stepEnd - t;
    const minute = minuteOfDay(t);
    const lambda = meta.baseRate * meta.currentLift * demandFactor(minute) * (dt / MIN);

    type Raw = { at: number; direction: "entry" | "exit" };
    const raw: Raw[] = [];

    // People leaving during this step
    const remaining: number[] = [];
    for (const e of exits) {
      if (e <= stepEnd) raw.push({ at: Math.max(t, e), direction: "exit" });
      else remaining.push(e);
    }
    exits = remaining;

    // People arriving (crowding suppresses arrivals: students go elsewhere)
    let arrivals = poisson(rng, lambda);
    const room = capacity - (trueOcc - raw.length);
    arrivals = Math.max(0, Math.min(arrivals, room));
    for (let i = 0; i < arrivals; i++) {
      const at = t + rng() * dt;
      raw.push({ at, direction: "entry" });
      exits.push(at + dwell(rng));
    }

    raw.sort((a, b) => a.at - b.at);
    for (const r of raw) {
      trueOcc += r.direction === "entry" ? 1 : -1;
      // Simulated sensor imperfection: occasionally a crossing is not detected.
      if (rng() < meta.missRate) continue;
      if (r.direction === "entry") {
        entriesToday += 1;
        if (occupancy + 1 > capacity) {
          // Impossible count (above capacity): reconcile instead of pretending.
          discrepancy += 1;
          adjustments += 1;
          lastAdjustmentAt = r.at;
        } else occupancy += 1;
      } else {
        exitsToday += 1;
        if (occupancy - 1 < 0) {
          // Impossible count (below zero): occupancy never goes negative.
          discrepancy -= 1;
          adjustments += 1;
          lastAdjustmentAt = r.at;
        } else occupancy -= 1;
      }
      const ms = minuteStart(r.at);
      let sample = history[history.length - 1];
      if (!sample || sample.t < ms) {
        // fill any skipped minutes so the series stays continuous
        while (sample && sample.t + MIN < ms) {
          const tt = sample.t + MIN;
          sample = { t: tt, occupancy: sample.occupancy, entries: 0, exits: 0, baseline: baselineOccupancy(meta, minuteOfDay(tt)) };
          history.push(sample);
        }
        sample = { t: ms, occupancy, entries: 0, exits: 0, baseline: baselineOccupancy(meta, minuteOfDay(ms)) };
        history.push(sample);
      } else {
        sample = { ...sample };
        history[history.length - 1] = sample;
      }
      if (r.direction === "entry") sample.entries += 1;
      else sample.exits += 1;
      sample.occupancy = occupancy;

      if (recordEvents) {
        newEvents.push({
          id: `${meta.id}-${seq++}`,
          at: r.at,
          facilityId: meta.id,
          direction: r.direction,
          occupancyAfter: occupancy,
        });
      }
    }

    // make sure a sample exists for the current minute even when quiet
    const curMinute = minuteStart(stepEnd - 1);
    let last = history[history.length - 1];
    while (!last || last.t < curMinute) {
      const tt = last ? last.t + MIN : curMinute;
      last = { t: tt, occupancy, entries: 0, exits: 0, baseline: baselineOccupancy(meta, minuteOfDay(tt)) };
      history.push(last);
    }
  }

  const events = recordEvents
    ? [...newEvents.reverse(), ...state.events].slice(0, MAX_EVENTS)
    : state.events;

  return {
    state: { ...state, occupancy, entriesToday, exitsToday, history, events, discrepancy, adjustments, lastAdjustmentAt },
    runtime: { exits, eventSeq: seq, trueOccupancy: trueOcc },
  };
}

/** Build today's history from the first bell up to `now`. */
export function buildFacilityDay(
  meta: FacilityMeta,
  capacity: number,
  dayStart: number,
  now: number,
  rng: Rng,
): { state: FacilityState; runtime: FacilityRuntime } {
  const start = dayStart - 10 * MIN;
  const empty: FacilityState = { id: meta.id, occupancy: 0, entriesToday: 0, exitsToday: 0, history: [], events: [], discrepancy: 0, adjustments: 0 };
  const runtime: FacilityRuntime = { exits: [], eventSeq: 1, trueOccupancy: 0 };
  // Fast-forward quietly, then record the final stretch so the event log is populated.
  const recordFrom = Math.max(start, now - 6 * MIN);
  const first = advanceFacility(empty, runtime, meta, capacity, start, recordFrom, rng, false);
  return advanceFacility(first.state, first.runtime, meta, capacity, recordFrom, now, rng, true);
}

export function entriesInWindow(history: OccupancySample[], fromMs: number): number {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const s = history[i];
    if (s.t < fromMs) break;
    n += s.entries;
  }
  return n;
}

export function exitsInWindow(history: OccupancySample[], fromMs: number): number {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const s = history[i];
    if (s.t < fromMs) break;
    n += s.exits;
  }
  return n;
}

export function averageOccupancy(history: OccupancySample[], fromMs = 0): number {
  const xs = history.filter((s) => s.t >= fromMs);
  if (!xs.length) return 0;
  return xs.reduce((a, s) => a + s.occupancy, 0) / xs.length;
}

export function peakOccupancy(history: OccupancySample[], fromMs = 0): { value: number; at: number } {
  let best = { value: 0, at: 0 };
  for (const s of history) {
    if (s.t >= fromMs && s.occupancy > best.value) best = { value: s.occupancy, at: s.t };
  }
  return best;
}

/**
 * Applies a staff-observed count (for example after a hallway walkthrough).
 * Records an anonymous correction event and resets the reconciliation counter.
 */
export function correctFacility(state: FacilityState, observed: number, at: number, seq: number): FacilityState {
  const event: CountEvent = { id: `${state.id}-c${seq}`, at, facilityId: state.id, direction: "correction", occupancyAfter: observed };
  const history = state.history.slice();
  const last = history[history.length - 1];
  if (last) history[history.length - 1] = { ...last, occupancy: observed };
  return { ...state, occupancy: observed, discrepancy: 0, adjustments: 0, lastAdjustmentAt: undefined, lastCorrectionAt: at, history, events: [event, ...state.events].slice(0, MAX_EVENTS) };
}

export type Confidence = { level: import("./types").ConfidenceLevel; reasons: string[] };

const QUIET_LIMIT = 12 * MIN;

/**
 * How much to trust the current estimate: is the sensor working, and do its
 * counts add up? A working sensor that counts nobody is quiet, not broken.
 */
export function estimateConfidence(state: FacilityState, now: number, running: boolean, feed: SensorFeed = "unknown"): Confidence {
  const reasons: string[] = [];
  if (!running || state.pausedSince) return { level: "insufficient", reasons: ["Simulated sensors paused — no new crossings are being counted"] };
  if (feed === "none") return { level: "insufficient", reasons: ["No doorway sensor has reported for this bathroom"] };
  if (feed === "offline") return { level: "insufficient", reasons: ["The doorway sensor stopped reporting"] };
  const lastEvent = state.events.find((e) => e.direction !== "correction");
  // Without heartbeats, quiet and broken look the same, so quiet can't be trusted.
  if (feed === "unknown" && (!lastEvent || now - lastEvent.at > QUIET_LIMIT)) return { level: "insufficient", reasons: ["No crossings counted in the last 12 minutes, and this sensor doesn't report whether it is working"] };
  if (feed === "catching-up") return { level: "low", reasons: ["The sensor was offline and is still sending what it counted"] };
  const drift = state.adjustments;
  const recentAdjust = state.lastAdjustmentAt && now - state.lastAdjustmentAt < 10 * MIN;
  if (drift >= 3) reasons.push(`${drift} impossible counts reconciled since the last correction`);
  if (recentAdjust) reasons.push("Count adjusted in the last 10 minutes");
  if (drift >= 3 || (recentAdjust && drift >= 2)) return { level: "low", reasons };
  if (drift >= 1) return { level: "medium", reasons: reasons.length ? reasons : [`${drift} impossible count reconciled since the last correction`] };
  // Every counting day starts at zero. That is an assumption until someone has been counted or has looked.
  if (!lastEvent && !state.lastCorrectionAt) return { level: "medium", reasons: ["The sensor is working and has counted nobody since the count restarted"] };
  return { level: "high", reasons: ["Entries and exits reconcile cleanly"] };
}

/** The same bathroom at the start of a new counting day: zero inside, nothing counted yet. */
export function newCountingDay(state: FacilityState, day: { key: string; began: number }): FacilityState {
  return { id: state.id, occupancy: 0, entriesToday: 0, exitsToday: 0, history: [], events: [], discrepancy: 0, adjustments: 0, day: day.key, dayBegan: day.began };
}
