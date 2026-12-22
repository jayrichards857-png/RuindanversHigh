import type { BellPeriod, BellSchedule, PeriodCategory, ScheduleSettings, Weekday } from "./types";

/**
 * Fictional bell schedules for the demo school. Times are minutes after midnight.
 *
 * The active schedule is chosen from Settings by weekday and installed with
 * `setActiveSchedule` by the demo provider, so every helper below follows the
 * schedule an administrator configures without threading it through each call.
 */
export interface Block {
  id: string;
  label: string;
  short: string;
  start: number;
  end: number;
  kind: "class" | "passing" | "lunch" | "before" | "after";
}

const hm = (h: number, m: number) => h * 60 + m;
const p = (id: string, label: string, short: string, start: number, end: number, kind: BellPeriod["kind"] = "class"): BellPeriod => ({
  id,
  label,
  short,
  start,
  end,
  kind,
});

export const REGULAR_PERIODS: BellPeriod[] = [
  p("p1", "Period 1", "P1", hm(7, 50), hm(8, 42)),
  p("p2", "Period 2", "P2", hm(8, 47), hm(9, 39)),
  p("p3", "Period 3", "P3", hm(9, 44), hm(10, 36)),
  p("p4", "Period 4", "P4", hm(10, 41), hm(11, 33)),
  p("lunch", "Lunch", "Lunch", hm(11, 33), hm(12, 8), "lunch"),
  p("p5", "Period 5", "P5", hm(12, 13), hm(13, 5)),
  p("p6", "Period 6", "P6", hm(13, 10), hm(14, 2)),
  p("p7", "Period 7", "P7", hm(14, 7), hm(14, 59)),
];

/** The regular schedule; historical analytics are generated against it. */
export const CLASS_PERIODS = REGULAR_PERIODS;

export const DEFAULT_SCHEDULES: BellSchedule[] = [
  { id: "regular", name: "Regular day", periods: REGULAR_PERIODS },
  {
    id: "early-release",
    name: "Early release",
    periods: [
      p("p1", "Period 1", "P1", hm(7, 50), hm(8, 30)),
      p("p2", "Period 2", "P2", hm(8, 35), hm(9, 15)),
      p("p3", "Period 3", "P3", hm(9, 20), hm(10, 0)),
      p("p4", "Period 4", "P4", hm(10, 5), hm(10, 45)),
      p("lunch", "Lunch", "Lunch", hm(10, 45), hm(11, 15), "lunch"),
      p("p5", "Period 5", "P5", hm(11, 20), hm(12, 0)),
      p("p6", "Period 6", "P6", hm(12, 5), hm(12, 45)),
      p("p7", "Period 7", "P7", hm(12, 50), hm(13, 30)),
    ],
  },
  {
    id: "assembly",
    name: "Assembly day",
    periods: [
      p("p1", "Period 1", "P1", hm(7, 50), hm(8, 35)),
      p("p2", "Period 2", "P2", hm(8, 40), hm(9, 25)),
      p("assembly", "Assembly", "Asm", hm(9, 30), hm(10, 15)),
      p("p3", "Period 3", "P3", hm(10, 20), hm(11, 5)),
      p("lunch", "Lunch", "Lunch", hm(11, 5), hm(11, 40), "lunch"),
      p("p4", "Period 4", "P4", hm(11, 45), hm(12, 30)),
      p("p5", "Period 5", "P5", hm(12, 35), hm(13, 20)),
      p("p6", "Period 6", "P6", hm(13, 25), hm(14, 10)),
      p("p7", "Period 7", "P7", hm(14, 15), hm(14, 59)),
    ],
  },
];

export const DEFAULT_SCHEDULE_SETTINGS: ScheduleSettings = {
  schedules: DEFAULT_SCHEDULES,
  weekdays: { "1": "regular", "2": "regular", "3": "early-release", "4": "regular", "5": "regular" },
  dismissalWindowMin: 10,
};

export const WEEKDAY_LABEL: Record<Weekday, string> = { "1": "Monday", "2": "Tuesday", "3": "Wednesday", "4": "Thursday", "5": "Friday" };

export const FIRST_BELL = REGULAR_PERIODS[0].start;
export const LAST_BELL = REGULAR_PERIODS[REGULAR_PERIODS.length - 1].end;

/** Minute of day the simulated demo starts at: well into Period 3 on a regular day. */
export const DEMO_START_MINUTE = hm(10, 2);

/* ----------------------------- Active schedule ---------------------------- */

let active: { id: string; name: string; periods: BellPeriod[]; dismissal: number } = {
  id: "regular",
  name: "Regular day",
  periods: REGULAR_PERIODS,
  dismissal: 10,
};

export function scheduleForDate(settings: ScheduleSettings, ms: number): BellSchedule {
  const dow = new Date(ms).getUTCDay();
  const key = (dow >= 1 && dow <= 5 ? String(dow) : "5") as Weekday;
  const id = settings.weekdays[key];
  return settings.schedules.find((s) => s.id === id) ?? settings.schedules[0];
}

/** People counts start again this long before the first bell. */
const COUNT_RESTART_MIN = 60;

/**
 * The day a doorway count belongs to. It changes at midnight and again an hour
 * before the first bell, so people who were in the building in the evening
 * (a game, cleaning) don't carry over into the school day.
 */
export function countingDay(settings: ScheduleSettings, ms: number): { key: string; began: number } {
  const midnight = new Date(ms).setUTCHours(0, 0, 0, 0);
  const periods = scheduleForDate(settings, ms).periods;
  const first = periods.length ? Math.min(...periods.map((p) => p.start)) : FIRST_BELL;
  const restart = midnight + Math.max(0, first - COUNT_RESTART_MIN) * 60_000;
  const date = new Date(midnight).toISOString().slice(0, 10);
  return ms >= restart ? { key: `${date} school`, began: restart } : { key: `${date} early`, began: midnight };
}

let activeSource: BellSchedule | null = null;

/** Installs the schedule for the simulated school day. Idempotent. */
export function setActiveSchedule(settings: ScheduleSettings, ms: number) {
  const s = scheduleForDate(settings, ms);
  if (activeSource === s && active.dismissal === settings.dismissalWindowMin) return;
  activeSource = s;
  const periods = s.periods.length ? [...s.periods].sort((a, b) => a.start - b.start) : REGULAR_PERIODS;
  active = { id: s.id, name: s.name, periods, dismissal: settings.dismissalWindowMin };
}

export function activeSchedule() {
  return { id: active.id, name: active.name, periods: active.periods };
}

export const firstBell = (periods: BellPeriod[] = active.periods) => periods[0]?.start ?? FIRST_BELL;
export const lastBell = (periods: BellPeriod[] = active.periods) => periods[periods.length - 1]?.end ?? LAST_BELL;

export function minuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
}

export function blockAt(ms: number, periods: BellPeriod[] = active.periods): Block {
  const m = minuteOfDay(ms);
  const first = firstBell(periods);
  const last = lastBell(periods);
  if (m < first) return { id: "before", label: "Before school", short: "AM", start: 0, end: first, kind: "before" };
  if (m >= last) return { id: "after", label: "After school", short: "PM", start: last, end: 24 * 60, kind: "after" };
  for (let i = 0; i < periods.length; i++) {
    const b = periods[i];
    if (m >= b.start && m < b.end) return b;
    const next = periods[i + 1];
    if (next && m >= b.end && m < next.start) {
      return { id: `passing-${b.id}`, label: "Passing time", short: "Passing", start: b.end, end: next.start, kind: "passing" };
    }
  }
  return periods[periods.length - 1];
}

/** The block that follows the current one (null after the last bell). */
export function nextBlock(ms: number, periods: BellPeriod[] = active.periods): Block | null {
  const cur = blockAt(ms, periods);
  if (cur.kind === "after") return null;
  const m = cur.end + 0.001;
  const d = new Date(ms);
  d.setUTCHours(0, 0, 0, 0);
  const nxt = blockAt(d.getTime() + m * 60_000, periods);
  if (nxt.kind === "passing") {
    // name the class after the passing time rather than "Passing time"
    const after = blockAt(d.getTime() + (nxt.end + 0.001) * 60_000, periods);
    return after.kind === "after" ? nxt : after;
  }
  return nxt.kind === "after" ? null : nxt;
}

/** The class period a timestamp belongs to (passing time maps to the next period). */
export function periodFor(ms: number, periods: BellPeriod[] = active.periods): BellPeriod {
  const m = minuteOfDay(ms);
  for (const b of periods) {
    if (m < b.end) return b;
  }
  return periods[periods.length - 1];
}

export const PERIOD_CATEGORY_LABEL: Record<PeriodCategory, string> = {
  first: "First period",
  morning: "Morning classes",
  lunch: "Lunch",
  afternoon: "Afternoon classes",
  passing: "Passing periods",
  dismissal: "Dismissal",
};

/** Which period-based policy applies at a moment, following the bell schedule. */
export function periodCategory(ms: number, periods: BellPeriod[] = active.periods, dismissalMin = active.dismissal): PeriodCategory {
  const b = blockAt(ms, periods);
  const m = minuteOfDay(ms);
  if (b.kind === "after" || (b.kind !== "before" && m >= lastBell(periods) - dismissalMin)) return "dismissal";
  if (b.kind === "before") return "first";
  if (b.kind === "passing") return "passing";
  if (b.kind === "lunch") return "lunch";
  const classes = periods.filter((x) => x.kind === "class");
  if (classes[0]?.id === b.id) return "first";
  const lunch = periods.find((x) => x.kind === "lunch");
  return lunch && b.start >= lunch.end ? "afternoon" : "morning";
}

/**
 * Relative restroom demand by minute of day, used by the facility model and
 * the analytics generator. Peaks around passing times and lunch, quieter in
 * the first minutes of each class.
 */
export function demandFactor(minute: number, periods: BellPeriod[] = active.periods): number {
  const first = firstBell(periods);
  const last = lastBell(periods);
  if (minute < first - 10 || minute > last + 10) return 0.05;
  if (minute < first) return 0.5;
  if (minute >= last) return 0.4;
  for (const b of periods) {
    if (minute >= b.start && minute < b.end) {
      if (b.kind === "lunch") return 1.9;
      const into = minute - b.start;
      const left = b.end - minute;
      if (into < 8) return 0.55; // lesson starting
      if (left < 6) return 1.25; // end-of-period rush
      return 0.95 + 0.1 * Math.sin((into / (b.end - b.start)) * Math.PI);
    }
  }
  return 2.3; // passing time
}

/** Validation for the schedule editor. Returns an error message or null. */
export function validatePeriods(periods: BellPeriod[]): string | null {
  if (periods.length === 0) return "A schedule needs at least one period.";
  const sorted = [...periods].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length; i++) {
    const x = sorted[i];
    if (!x.label.trim()) return "Every period needs a name.";
    if (x.end <= x.start) return `${x.label} must end after it starts.`;
    if (i > 0 && x.start < sorted[i - 1].end) return `${x.label} overlaps ${sorted[i - 1].label}.`;
  }
  return null;
}

export function formatMinuteOfDay(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = Math.round(minute % 60);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export const toTimeInput = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(Math.round(minute % 60)).padStart(2, "0")}`;

export function fromTimeInput(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
