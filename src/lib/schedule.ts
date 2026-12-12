/**
 * Fictional bell schedule for the demo school. Times are minutes after midnight.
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

export const CLASS_PERIODS: Block[] = [
  { id: "p1", label: "Period 1", short: "P1", start: hm(7, 50), end: hm(8, 42), kind: "class" },
  { id: "p2", label: "Period 2", short: "P2", start: hm(8, 47), end: hm(9, 39), kind: "class" },
  { id: "p3", label: "Period 3", short: "P3", start: hm(9, 44), end: hm(10, 36), kind: "class" },
  { id: "p4", label: "Period 4", short: "P4", start: hm(10, 41), end: hm(11, 33), kind: "class" },
  { id: "lunch", label: "Lunch", short: "Lunch", start: hm(11, 33), end: hm(12, 8), kind: "lunch" },
  { id: "p5", label: "Period 5", short: "P5", start: hm(12, 13), end: hm(13, 5), kind: "class" },
  { id: "p6", label: "Period 6", short: "P6", start: hm(13, 10), end: hm(14, 2), kind: "class" },
  { id: "p7", label: "Period 7", short: "P7", start: hm(14, 7), end: hm(14, 59), kind: "class" },
];

export const FIRST_BELL = CLASS_PERIODS[0].start;
export const LAST_BELL = CLASS_PERIODS[CLASS_PERIODS.length - 1].end;

/** Minute of day the simulated demo starts at: well into Period 3. */
export const DEMO_START_MINUTE = hm(10, 2);

export function minuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

export function blockAt(ms: number): Block {
  const m = minuteOfDay(ms);
  if (m < FIRST_BELL) {
    return { id: "before", label: "Before school", short: "AM", start: 0, end: FIRST_BELL, kind: "before" };
  }
  if (m >= LAST_BELL) {
    return { id: "after", label: "After school", short: "PM", start: LAST_BELL, end: 24 * 60, kind: "after" };
  }
  for (let i = 0; i < CLASS_PERIODS.length; i++) {
    const b = CLASS_PERIODS[i];
    if (m >= b.start && m < b.end) return b;
    const next = CLASS_PERIODS[i + 1];
    if (next && m >= b.end && m < next.start) {
      return {
        id: `passing-${b.id}`,
        label: `Passing time`,
        short: "Passing",
        start: b.end,
        end: next.start,
        kind: "passing",
      };
    }
  }
  return CLASS_PERIODS[CLASS_PERIODS.length - 1];
}

/** The class period a timestamp belongs to (passing time maps to the next period). */
export function periodFor(ms: number): Block {
  const m = minuteOfDay(ms);
  for (const b of CLASS_PERIODS) {
    if (m < b.end) return b;
  }
  return CLASS_PERIODS[CLASS_PERIODS.length - 1];
}

/**
 * Relative restroom demand by minute of day, used by the facility model and
 * the analytics generator. Peaks around passing times and lunch, quieter in
 * the first minutes of each class.
 */
export function demandFactor(minute: number): number {
  if (minute < FIRST_BELL - 10 || minute > LAST_BELL + 10) return 0.05;
  if (minute < FIRST_BELL) return 0.5;
  if (minute >= LAST_BELL) return 0.4;
  for (let i = 0; i < CLASS_PERIODS.length; i++) {
    const b = CLASS_PERIODS[i];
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
