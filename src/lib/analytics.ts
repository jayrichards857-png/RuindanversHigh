/**
 * Fictional historical data for the Analytics page of DEMO schools, generated
 * deterministically from the date so every visit shows the same history.
 *
 * Two independent datasets are produced on purpose:
 *  - PASS records (digital): when a pass started and ended.
 *  - FACILITY counts (physical, anonymous): entries and occupancy estimates.
 * They are never joined at the individual level.
 */
import { mulberry32, poisson, skewed } from "./random";
import { CLASS_PERIODS, demandFactor } from "./schedule";
import { DEFAULT_CAPACITY, DEFAULT_POLICIES, DESTINATIONS, DWELL_MEDIAN_MIN, FACILITIES } from "./school";
import { previousSchoolDays } from "./seed";
import type { DestinationKind, FacilityId } from "./types";

export const BLOCKS = CLASS_PERIODS; // P1–P4, Lunch, P5–P7

export const KIND_LIMIT: Record<DestinationKind, number> = {
  bathroom: DEFAULT_POLICIES["b1-boys"].timeLimitMin,
  nurse: DEFAULT_POLICIES.nurse.timeLimitMin,
  office: DEFAULT_POLICIES.office.timeLimitMin,
  library: DEFAULT_POLICIES.library.timeLimitMin,
  counseling: DEFAULT_POLICIES.counseling.timeLimitMin,
};
const DWELL_MEAN = DWELL_MEDIAN_MIN * Math.exp(0.4 ** 2 / 2);

export interface DayRecord {
  date: number; // midnight ms
  passes: number;
  passesByBlock: number[];
  passesByKind: Record<DestinationKind, number>;
  durations: { kind: DestinationKind; dest: string; minutes: number }[];
  /** Passes per destination id, per class period (pass records). */
  passesByDest: Record<string, number[]>;
  /** Minutes each destination was closed or unavailable during school hours (fictional). */
  unavailableMin: Record<string, number>;
  /** Closure events per destination (fictional). */
  closures: Record<string, number>;
  /** Request outcomes (pass records). */
  outcomes: { approved: number; denied: number; expired: number; cancelled: number };
  /** Mean seconds from request to decision for teacher-approved requests. */
  waitMeanSec: number;
  /** Passes whose duration ran past the destination limit, and past the unresolved threshold. */
  overdue: number;
  unresolved: number;
  /** Anonymous estimate adjustments (clamps and staff corrections) per facility. */
  adjustments: Record<FacilityId, number>;
  /** per facility */
  entries: Record<FacilityId, number>;
  entriesByBlock: Record<FacilityId, number[]>;
  /** average estimated occupancy per block */
  occByBlock: Record<FacilityId, number[]>;
  /** average estimated occupancy per 10-minute slot of the school day */
  occBySlot: Record<FacilityId, number[]>;
}

/** The part of a day that reports use. A real school's come from its own passes (src/server/reports.ts). */
export type ReportDay = Pick<DayRecord, "date" | "passes" | "passesByBlock" | "passesByKind" | "passesByDest" | "durations" | "overdue" | "unresolved">;

export const SLOT_MIN = 10;
export const SLOT_STARTS: number[] = (() => {
  const out: number[] = [];
  for (let m = BLOCKS[0].start; m < BLOCKS[BLOCKS.length - 1].end; m += SLOT_MIN) out.push(m);
  return out;
})();

const KIND_SHARE: [DestinationKind, number][] = [
  ["bathroom", 0.6],
  ["library", 0.16],
  ["nurse", 0.11],
  ["office", 0.09],
  ["counseling", 0.04],
];
/** Lunch shifts demand toward the library and nurse. */
const LUNCH_SHARE: [DestinationKind, number][] = [
  ["bathroom", 0.5],
  ["library", 0.27],
  ["nurse", 0.12],
  ["office", 0.07],
  ["counseling", 0.04],
];
/** Daily chance of an unplanned closure for each destination (fictional). */
const CLOSURE_ODDS: Record<string, number> = { "b1-boys": 0.05, "b1-girls": 0.05, "b2-boys": 0.06, "b2-girls": 0.07, "b3-boys": 0.12, "b3-girls": 0.08, "b3-neutral": 0.04, nurse: 0.05, office: 0.02, library: 0.1, counseling: 0.06 };

/** Second-floor girls' bathroom demand has trended upward over the last three weeks. */
function floorLift(id: FacilityId, index: number) {
  return id === "b2-girls" ? 1 + Math.max(0, 0.7 * (1 - index / 15)) : 1;
}

/** Minutes of the school day covered by the class periods. */
export const SCHOOL_DAY_MIN = BLOCKS[BLOCKS.length - 1].end - BLOCKS[0].start;

const KIND_MEDIAN: Record<DestinationKind, number> = { bathroom: 5.2, nurse: 13, office: 7, library: 17, counseling: 15 };

function blockDemand(b: (typeof BLOCKS)[number]) {
  let total = 0;
  for (let m = b.start; m < b.end; m++) total += demandFactor(m);
  return total;
}

function generateDay(date: number, index: number): DayRecord {
  const rng = mulberry32(Math.floor(date / 86_400_000) * 7919);
  const dow = new Date(date).getUTCDay();
  const weekday = [1, 0.93, 1.0, 1.02, 1.04, 1.1, 1][dow];
  // gentle seasonality: activity rises slightly toward the most recent weeks
  const season = 0.94 + 0.08 * (1 - index / 120);
  const dayNoise = 0.92 + rng() * 0.16;
  const dayFactor = weekday * season * dayNoise;

  // ---- passes (digital records) ----
  const demands = BLOCKS.map(blockDemand);
  const demandSum = demands.reduce((a, b) => a + b, 0);
  const passesByBlock = demands.map((d, i) => {
    const lunch = BLOCKS[i].kind === "lunch";
    const base = 205 * dayFactor * (d / demandSum) * (lunch ? 0.35 : 1.12);
    return poisson(rng, base);
  });
  const passes = passesByBlock.reduce((a, b) => a + b, 0);
  const passesByKind = { bathroom: 0, nurse: 0, office: 0, library: 0, counseling: 0 } as Record<DestinationKind, number>;
  const durations: DayRecord["durations"] = [];
  const passesByDest: Record<string, number[]> = Object.fromEntries(DESTINATIONS.map((d) => [d.id, BLOCKS.map(() => 0)]));
  const floorWeights = FACILITIES.map((f) => f.baseRate * floorLift(f.id, index));
  const floorTotal = floorWeights.reduce((a, b) => a + b, 0);
  BLOCKS.forEach((b, bi) => {
    const shares = b.kind === "lunch" ? LUNCH_SHARE : KIND_SHARE;
    for (let i = 0; i < passesByBlock[bi]; i++) {
      let r = rng();
      let kind: DestinationKind = "bathroom";
      for (const [k, share] of shares) {
        if (r < share) {
          kind = k;
          break;
        }
        r -= share;
      }
      let dest: string = kind;
      if (kind === "bathroom") {
        let f = rng() * floorTotal;
        dest = FACILITIES[FACILITIES.length - 1].id;
        for (let j = 0; j < FACILITIES.length; j++) {
          if (f < floorWeights[j]) {
            dest = FACILITIES[j].id;
            break;
          }
          f -= floorWeights[j];
        }
      }
      passesByKind[kind]++;
      passesByDest[dest][bi]++;
      durations.push({ kind, dest, minutes: Math.max(0.8, skewed(rng, KIND_MEDIAN[kind], kind === "bathroom" ? 0.38 : 0.42)) });
    }
  });

  const overdue = durations.filter((d) => d.minutes > KIND_LIMIT[d.kind]).length;
  const unresolved = durations.filter((d) => d.minutes > KIND_LIMIT[d.kind] + 7).length;
  const outcomes = {
    approved: passes,
    denied: poisson(rng, passes * 0.055 * dayFactor),
    expired: poisson(rng, passes * 0.022),
    cancelled: poisson(rng, passes * 0.018),
  };
  const waitMeanSec = 38 + 30 * (dayFactor - 0.85) + rng() * 22;

  // ---- facility counts (anonymous, aggregate) ----
  const entries = {} as Record<FacilityId, number>;
  const entriesByBlock = {} as Record<FacilityId, number[]>;
  const occByBlock = {} as Record<FacilityId, number[]>;
  const occBySlot = {} as Record<FacilityId, number[]>;
  for (const f of FACILITIES) {
    const cap = DEFAULT_CAPACITY[f.id];
    // the second floor has trended upward over the last three weeks
    const lift = floorLift(f.id, index);
    const rate = (m: number) => f.baseRate * demandFactor(m) * dayFactor * lift;
    entriesByBlock[f.id] = BLOCKS.map((b) => {
      let lambda = 0;
      for (let m = b.start; m < b.end; m++) lambda += rate(m);
      return poisson(rng, lambda);
    });
    entries[f.id] = entriesByBlock[f.id].reduce((a, b) => a + b, 0);
    occByBlock[f.id] = BLOCKS.map((b, i) => {
      const perMin = entriesByBlock[f.id][i] / (b.end - b.start);
      return Math.min(cap, perMin * DWELL_MEAN);
    });
    occBySlot[f.id] = SLOT_STARTS.map((s) => {
      let lambda = 0;
      for (let m = s; m < s + SLOT_MIN; m++) lambda += rate(m);
      const observed = poisson(rng, lambda) / SLOT_MIN;
      return Math.min(cap, observed * DWELL_MEAN);
    });
  }

  const adjustments = {} as Record<FacilityId, number>;
  for (const f of FACILITIES) adjustments[f.id] = poisson(rng, entries[f.id] * f.missRate * 0.7 + 0.3);

  // ---- availability (fictional closures: maintenance, nurse coverage, library class bookings) ----
  const unavailableMin: Record<string, number> = {};
  const closures: Record<string, number> = {};
  for (const d of DESTINATIONS) {
    const p = CLOSURE_ODDS[d.id] ?? 0.04;
    let minutes = 0;
    let count = 0;
    if (rng() < p) {
      count++;
      minutes += 15 + Math.round(rng() * 45);
    }
    if (rng() < p / 4) {
      count++;
      minutes += 10 + Math.round(rng() * 20);
    }
    unavailableMin[d.id] = minutes;
    closures[d.id] = count;
  }

  return { date, passes, passesByBlock, passesByKind, passesByDest, durations, outcomes, waitMeanSec, overdue, unresolved, entries, entriesByBlock, occByBlock, occBySlot, adjustments, unavailableMin, closures };
}

const cache = new Map<number, DayRecord[]>();

/** The `count` school days before `todayMidnight`, oldest first. */
export function historyBefore(todayMidnight: Date, count: number): DayRecord[] {
  const key = todayMidnight.getTime() * 1000 + count;
  const hit = cache.get(key);
  if (hit) return hit;
  const days = previousSchoolDays(todayMidnight, count);
  const records = days.map((d, i) => generateDay(d.getTime(), i)).reverse();
  cache.set(key, records);
  return records;
}

export function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}


