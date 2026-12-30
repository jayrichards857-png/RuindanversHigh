/**
 * Simulated hallway cameras with watch areas (demo schools only).
 *
 * Each camera covers a public hallway or the space under or beside a
 * stairwell. The simulation produces anonymous figures that come into view,
 * stay a while and leave. The only facts kept are "a figure is in view since
 * time X": no image, no face, no body measurements, no identity, and no link
 * to any pass or student. A figure can be a student, a teacher, a custodian
 * or a visitor; the camera cannot tell and HallTempo never guesses.
 *
 * During class, a figure that stays in a watch area longer than the school's
 * limit (Settings → lingerMinutes) raises an "area-lingering" alert for staff
 * to take a look. That is a prompt to walk by, never a finding about anyone.
 */
import { blockAt, type Block } from "./schedule";
import { HALLWAY_ZONES } from "./school";
import type { Settings, WatchZone, ZonePerson, ZoneState } from "./types";

const MIN = 60_000;
const MAX_PEOPLE = 40;
const MAX_CATCH_UP = 10 * MIN;

export const DEFAULT_LINGER_MIN = 5;
export const lingerMinutes = (s: Settings) => s.lingerMinutes ?? DEFAULT_LINGER_MIN;

/** People coming into view per minute, by time of day and kind of area. */
function arrivalRate(kind: Block["kind"], zone: WatchZone): number {
  // Main hallways are busiest; back hallways are quiet, which is why people gather there.
  const scale = zone.kind === "hallway" ? 1 : zone.kind === "stairwell" ? 0.5 : 0.2;
  switch (kind) {
    case "passing":
      return 22 * scale;
    case "lunch":
      return 5 * scale;
    case "class":
      return 0.9 * scale;
    default:
      return 1.6 * scale;
  }
}

/** Chance per minute that a small group settles in the area (stays several minutes). */
function groupRate(kind: Block["kind"], zone: WatchZone): number {
  // With twelve cameras this works out to about one new group every eight minutes of class.
  const w = zone.kind === "stairwell" ? 1 : zone.kind === "back-hallway" ? 1.25 : 0.3;
  if (kind === "class") return 0.012 * w;
  if (kind === "passing") return 0.018 * w; // stays on after the bell
  if (kind === "lunch") return 0.04 * w; // ordinary at lunch; never alerted
  return 0.008 * w;
}

const count = (expected: number, rnd: () => number) => {
  const whole = Math.floor(expected);
  return whole + (rnd() < expected - whole ? 1 : 0);
};

function emptyZone(id: string, t: number): ZoneState {
  return { id, people: [], asOf: t, crossings: [], seq: 1 };
}

function addCrossing(crossings: ZoneState["crossings"], at: number) {
  const t = at - (at % MIN);
  const last = crossings[crossings.length - 1];
  if (last && last.t === t) last.n += 1;
  else if (last && last.t > t) {
    const hit = crossings.find((c) => c.t === t);
    if (hit) hit.n += 1;
    else {
      crossings.push({ t, n: 1 });
      crossings.sort((a, b) => a.t - b.t);
    }
  } else crossings.push({ t, n: 1 });
}

function walker(zone: WatchZone, z: ZoneState, at: number, rnd: () => number, kind: Block["kind"]): ZonePerson {
  const busy = kind === "passing";
  // Most people walk straight through; a few stop briefly (water fountain, locker, a quick word).
  const stops = !busy && rnd() < 0.12;
  const minutes = stops ? 0.8 + rnd() * 2.6 : busy ? 0.15 + rnd() * 0.35 : 0.2 + rnd() * 0.5;
  return {
    id: `${zone.id}-${z.seq++}`,
    since: at,
    leaveAt: at + minutes * MIN,
    x: stops ? 0.15 + rnd() * 0.7 : rnd(),
    y: 0.6 + rnd() * 0.3,
    still: stops,
    dir: rnd() < 0.5 ? 1 : -1,
  };
}

function group(zone: WatchZone, z: ZoneState, at: number, rnd: () => number, minutes?: number, size?: number): ZonePerson[] {
  const n = size ?? (zone.kind === "hallway" ? 1 + (rnd() < 0.4 ? 1 : 0) : 2 + (rnd() < 0.35 ? 1 : 0));
  const stay = minutes ?? 6 + rnd() * 8;
  // Under the stairs the group gathers in the alcove (right side of the view).
  // Under the stairs a group gathers in the alcove; in a back hallway, toward the dead end.
  const cx = zone.kind === "stairwell" ? 0.66 + rnd() * 0.12 : zone.kind === "back-hallway" ? 0.55 + rnd() * 0.3 : 0.25 + rnd() * 0.5;
  const out: ZonePerson[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: `${zone.id}-${z.seq++}`,
      since: at + i * rnd() * 20_000,
      leaveAt: at + stay * MIN + rnd() * 40_000,
      x: Math.min(0.95, Math.max(0.05, cx + (i - (n - 1) / 2) * 0.07)),
      y: 0.68 + rnd() * 0.12,
      still: true,
      dir: rnd() < 0.5 ? 1 : -1,
    });
  }
  return out;
}

/**
 * The starting picture for a demo school's watch areas. If the demo opens
 * during class, two people are already under the first stairwell, past the
 * default limit, so the lingering alert can be seen without waiting.
 */
export function createZones(t: number, rnd: () => number): Record<string, ZoneState> {
  const zones: Record<string, ZoneState> = {};
  const kind = blockAt(t).kind;
  for (const zone of HALLWAY_ZONES) {
    const z = emptyZone(zone.id, t);
    // A few walkers already in view.
    const n = count(arrivalRate(kind, zone) * 0.5, rnd);
    for (let i = 0; i < n; i++) z.people.push(walker(zone, z, t - rnd() * 20_000, rnd, kind));
    zones[zone.id] = z;
  }
  const first = HALLWAY_ZONES.find((zone) => zone.kind === "stairwell");
  if (first && kind === "class") zones[first.id].people.push(...group(first, zones[first.id], t - (DEFAULT_LINGER_MIN + 1.5) * MIN, rnd, DEFAULT_LINGER_MIN + 8, 2));
  for (const z of Object.values(zones)) for (const p of z.people) if (p.since <= t) addCrossing(z.crossings, p.since);
  return zones;
}

/** Moves the simulated watch areas forward from `from` to `t` (school ms). */
export function advanceZones(zones: Record<string, ZoneState>, from: number, t: number, rnd: () => number): Record<string, ZoneState> {
  const out: Record<string, ZoneState> = {};
  const start = Math.max(from, t - MAX_CATCH_UP);
  for (const zone of HALLWAY_ZONES) {
    const prev = zones[zone.id] ?? emptyZone(zone.id, start);
    const z: ZoneState = { ...prev, people: prev.people.slice(), crossings: prev.crossings.map((c) => ({ ...c })) };
    for (let s = start; s < t; s += MIN) {
      const dt = Math.min(MIN, t - s);
      const kind = blockAt(s).kind;
      const n = count((arrivalRate(kind, zone) * dt) / MIN, rnd);
      for (let i = 0; i < n; i++) {
        const p = walker(zone, z, s + rnd() * dt, rnd, kind);
        addCrossing(z.crossings, p.since);
        if (p.leaveAt > t) z.people.push(p);
      }
      if (rnd() < (groupRate(kind, zone) * dt) / MIN) {
        for (const p of group(zone, z, s + rnd() * dt, rnd)) {
          addCrossing(z.crossings, p.since);
          if (p.leaveAt > t) z.people.push(p);
        }
      }
    }
    z.people = z.people.filter((p) => p.leaveAt > t);
    if (z.people.length > MAX_PEOPLE) z.people = z.people.sort((a, b) => a.since - b.since).slice(-MAX_PEOPLE);
    z.crossings = z.crossings.filter((c) => c.t >= t - 30 * MIN);
    z.asOf = t;
    out[zone.id] = z;
  }
  return out;
}

/** Figures in view that have stayed at least `minutes`, as of the zone's last update. */
export function lingering(z: ZoneState | undefined, minutes: number): ZonePerson[] {
  if (!z) return [];
  return z.people.filter((p) => p.since <= z.asOf && z.asOf - p.since >= minutes * MIN);
}

/** People who came into view in the last 30 minutes. */
export function crossingsLast30(z: ZoneState | undefined): number {
  if (!z) return 0;
  return z.crossings.filter((c) => c.t >= z.asOf - 30 * MIN).reduce((n, c) => n + c.n, 0);
}

/** Figures in view as of the zone's last update. */
export function inView(z: ZoneState | undefined): ZonePerson[] {
  if (!z) return [];
  return z.people.filter((p) => p.since <= z.asOf && p.leaveAt > z.asOf);
}
