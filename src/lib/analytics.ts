/**
 * Fictional historical data for the Analytics page, generated
 * deterministically from the date so every visit shows the same history.
 *
 * Two independent datasets are produced on purpose:
 *  - PASS records (digital): when a pass started and ended.
 *  - FACILITY counts (physical, anonymous): entries and occupancy estimates.
 * They are never joined at the individual level.
 */
import { mulberry32, poisson, skewed } from "./random";
import { CLASS_PERIODS, demandFactor } from "./schedule";
import { DEFAULT_CAPACITY, DEFAULT_POLICIES, DWELL_MEDIAN_MIN, FACILITIES } from "./school";
import { previousSchoolDays } from "./seed";
import type { DestinationKind, FacilityId } from "./types";

export const BLOCKS = CLASS_PERIODS; // P1–P4, Lunch, P5–P7
const DWELL_MEAN = DWELL_MEDIAN_MIN * Math.exp(0.4 ** 2 / 2);

export interface DayRecord {
  date: number; // midnight ms
  passes: number;
  passesByBlock: number[];
  passesByKind: Record<DestinationKind, number>;
  durations: { kind: DestinationKind; minutes: number }[];
  /** per facility */
  entries: Record<FacilityId, number>;
  entriesByBlock: Record<FacilityId, number[]>;
  /** average estimated occupancy per block */
  occByBlock: Record<FacilityId, number[]>;
  /** average estimated occupancy per 10-minute slot of the school day */
  occBySlot: Record<FacilityId, number[]>;
}

export const SLOT_MIN = 10;
export const SLOT_STARTS: number[] = (() => {
  const out: number[] = [];
  for (let m = BLOCKS[0].start; m < BLOCKS[BLOCKS.length - 1].end; m += SLOT_MIN) out.push(m);
  return out;
})();

const KIND_SHARE: [DestinationKind, number][] = [
  ["bathroom", 0.62],
  ["library", 0.17],
  ["nurse", 0.11],
  ["office", 0.1],
];
const KIND_MEDIAN: Record<DestinationKind, number> = { bathroom: 5.2, nurse: 13, office: 7, library: 17 };

function blockDemand(b: (typeof BLOCKS)[number]) {
  let total = 0;
  for (let m = b.start; m < b.end; m++) total += demandFactor(m);
  return total;
}

function generateDay(date: number, index: number): DayRecord {
  const rng = mulberry32(Math.floor(date / 86_400_000) * 7919);
  const dow = new Date(date).getDay();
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
  const passesByKind = { bathroom: 0, nurse: 0, office: 0, library: 0 } as Record<DestinationKind, number>;
  const durations: DayRecord["durations"] = [];
  for (let i = 0; i < passes; i++) {
    let r = rng();
    let kind: DestinationKind = "bathroom";
    for (const [k, share] of KIND_SHARE) {
      if (r < share) {
        kind = k;
        break;
      }
      r -= share;
    }
    passesByKind[kind]++;
    durations.push({ kind, minutes: Math.max(0.8, skewed(rng, KIND_MEDIAN[kind], kind === "bathroom" ? 0.38 : 0.42)) });
  }

  // ---- facility counts (anonymous, aggregate) ----
  const entries = {} as Record<FacilityId, number>;
  const entriesByBlock = {} as Record<FacilityId, number[]>;
  const occByBlock = {} as Record<FacilityId, number[]>;
  const occBySlot = {} as Record<FacilityId, number[]>;
  for (const f of FACILITIES) {
    const cap = DEFAULT_CAPACITY[f.id];
    // the second floor has trended upward over the last three weeks
    const lift = f.id === "bath-2" ? 1 + Math.max(0, 0.55 * (1 - index / 15)) : 1;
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

  return { date, passes, passesByBlock, passesByKind, durations, entries, entriesByBlock, occByBlock, occBySlot };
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

export const KIND_LIMIT: Record<DestinationKind, number> = {
  bathroom: DEFAULT_POLICIES["bath-1"].timeLimitMin,
  nurse: DEFAULT_POLICIES.nurse.timeLimitMin,
  office: DEFAULT_POLICIES.office.timeLimitMin,
  library: DEFAULT_POLICIES.library.timeLimitMin,
};
