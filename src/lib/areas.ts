/**
 * What RealPass can honestly say about a place right now. There are five
 * answers, and none of them is "safe".
 *
 * The rule behind all of it: sensors and cameras can only show that somebody
 * IS there. When they show nobody, the answer is "unknown", never "empty".
 * Only a named member of staff who went there and looked can say empty, and
 * that lasts ten minutes, or until anything happens there.
 */
import { AREA_KINDS, type AreaKind } from "./building";
import { deviceFeed, type AreaSource } from "./live";
import type { FacilityView, SimState, World } from "./engine";
import { formatClock } from "./format";
import { AREAS, DESTINATIONS, HALLWAY_ZONES } from "./school";
import type { AreaCheck, DemoState, FacilityId, Role } from "./types";
import { actorFor } from "./actors";

const MIN = 60_000;
export const CHECK_LASTS_MS = 10 * MIN;
/** Someone who just stepped out of a camera's view is still counted as there. */
const SEEN_HOLD_MS = MIN;
/** A working source says something at least every minute. */
const QUIET_LIMIT_MS = 3 * MIN;

export type AreaStatus = "occupied" | "verified-empty" | "unknown" | "unavailable" | "unreliable";

export const AREA_STATUS: Record<AreaStatus, { label: string; means: string }> = {
  occupied: { label: "Occupied", means: "A sensor, a camera or a member of staff noticed someone there." },
  "verified-empty": { label: "Verified empty", means: "A named member of staff went there, looked, and found nobody. Lasts 10 minutes." },
  unknown: { label: "Unknown", means: "Nobody is noticed right now, or nothing watches this place. It may not be empty." },
  unavailable: { label: "Camera unavailable", means: "The camera or sensor there isn't working, so it can't notice anyone." },
  unreliable: { label: "Detection unreliable", means: "The camera or sensor works, but its numbers can't be trusted right now." },
};

export interface AreaView {
  id: string;
  kind: AreaKind | "bathroom";
  name: string;
  floor: number;
  status: AreaStatus;
  /** What the answer is based on, in one sentence. */
  basis: string;
  /** About how many people, when a working source sees some. */
  count?: number;
  capacity?: number;
  crowded?: boolean;
  /** A camera sees someone there right now (not only a count at a door). */
  inView?: boolean;
  /** How many cameras or sensors watch it. */
  sources: number;
  /** The staff check that still counts. */
  check?: { by: string; at: number; until: number };
  /** The last check, when it no longer counts. */
  oldCheck?: { by: string; at: number; why: string };
}

export const kindLabel = (k: AreaView["kind"]) => (k === "bathroom" ? "Bathroom" : AREA_KINDS[k]);

/** What the sensors of one place say. Never says "empty". */
interface Evidence {
  status: Exclude<AreaStatus, "verified-empty">;
  basis: string;
  count?: number;
  crowded?: boolean;
  inView?: boolean;
  sources: number;
  /** The last time anything was noticed there. A check from before that no longer counts. */
  activityAt: number;
}

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

function sourceTrouble(s: AreaSource, now: number): { status: "unavailable" | "unreliable"; why: string } | null {
  const gone = (why: string) => ({ status: "unavailable" as const, why });
  const shaky = (why: string) => ({ status: "unreliable" as const, why });
  const feed = deviceFeed(s.device, now);
  if (feed === "offline" || feed === "unknown") return gone("the gateway isn't reporting");
  if (s.cameraStatus === "offline") return gone("the camera isn't sending");
  if (s.moduleStatus && s.moduleStatus !== "running") return gone(s.moduleStatus === "too-slow" ? "the gateway can't keep up" : "the counting isn't running");
  if (s.kind === "view" && (s.at === null || now - s.at > QUIET_LIMIT_MS)) return gone("nothing has come in for a while");
  if (s.cameraStatus === "obstructed") return shaky("the camera looks blocked");
  if (s.cameraStatus === "moved") return shaky("the camera seems to have been turned");
  if (s.cameraStatus === "dark") return shaky("the picture is too dark");
  if (s.cameraStatus === "frozen") return shaky("the picture is frozen");
  if (s.cameraStatus === "degraded") return shaky("the camera's picture is poor");
  if (feed === "catching-up") return shaky("the gateway is behind");
  if (s.reliability === "low") return shaky("the count isn't adding up");
  return null;
}

/** Joins everything that watches one area. `zero` is what each door read when staff last found the room empty. */
function areaEvidence(all: AreaSource[], now: number, area: { addCameras?: boolean }, zero: SimState["doorZero"] = {}): Evidence {
  const activityAt = Math.max(0, ...all.map((s) => s.seenAt ?? 0));
  const sources = all.filter((s) => s.kind !== "flow");
  if (!sources.length) return { status: "unknown", basis: "No camera or sensor watches this place.", sources: 0, activityAt };
  const checked = sources.map((s) => ({ s, trouble: sourceTrouble(s, now) }));
  const good = checked.filter((c) => !c.trouble).map((c) => c.s);
  const views = good.filter((s) => s.kind === "view").map((s) => s.occupancy);
  // In minus out, over every door of the room.
  const doors = good.filter((s) => s.kind === "doors").reduce((a, s) => a + s.occupancy - (zero[s.zoneId]?.day === s.day ? zero[s.zoneId].n : 0), 0);
  const inView = area.addCameras ? views.reduce((a, n) => a + n, 0) : Math.max(0, ...views);
  const count = Math.max(inView, doors, 0);
  const crowded = good.some((s) => s.crowdedSince !== null);
  const seen = good.some((s) => s.kind === "view" && s.seenAt !== null && now - s.seenAt < SEEN_HOLD_MS);
  if (count > 0 || seen) return { status: "occupied", basis: count > 0 ? `About ${people(count)} noticed.` : "Someone was there less than a minute ago.", count: count || undefined, crowded, inView: inView > 0 || seen, sources: sources.length, activityAt };
  const bad = checked.find((c) => c.trouble?.status === "unavailable") ?? checked.find((c) => c.trouble);
  if (bad?.trouble) {
    const several = sources.length > 1 ? `${checked.filter((c) => c.trouble).length} of ${sources.length} cameras: ` : "";
    const maybe = bad.s.occupancy > 0 && bad.trouble.status === "unreliable" ? " Someone may be there." : "";
    return { status: bad.trouble.status, basis: `${(several + bad.trouble.why).replace(/^./, (c) => c.toUpperCase())}.${maybe}`, sources: sources.length, activityAt };
  }
  return { status: "unknown", basis: "Nobody is noticed right now. That doesn't prove it is empty.", sources: sources.length, activityAt };
}

function bathroomEvidence(f: FacilityView, simulated: boolean): Evidence {
  const activityAt = Math.max(f.seenAt ?? 0, f.events.find((e) => e.direction !== "correction")?.at ?? 0);
  const base = { sources: f.feed === "none" ? 0 : 1, activityAt };
  if (f.feed === "none") return { ...base, status: "unknown", basis: "No sensor counts at this doorway." };
  if (f.feed === "offline") return { ...base, status: "unavailable", basis: "The doorway sensor isn't reporting." };
  if (simulated && f.pausedSince) return { ...base, status: "unavailable", basis: "The simulated doorway sensor is paused." };
  const shaky = f.confidence.level === "low" || f.confidence.level === "insufficient";
  if (shaky || f.feed === "catching-up") return { ...base, status: "unreliable", basis: `${f.feed === "catching-up" ? "The doorway sensor is behind." : "The doorway count isn't adding up."}${f.occupancy > 0 ? " Someone may be there." : ""}` };
  if (f.occupancy > 0) return { ...base, status: "occupied", basis: `The doorway sensor counts about ${people(f.occupancy)} inside.`, count: f.occupancy };
  return { ...base, status: "unknown", basis: f.feed === "unknown" ? "The doorway sensor counts nobody, and doesn't say whether it is working." : "The doorway sensor counts nobody inside. That doesn't prove it is empty." };
}

/** Why a check no longer counts, or null while it does. */
export function checkEnded(c: AreaCheck, activityAt: number, passAt: number, now: number): string | null {
  if (c.ended) return c.ended.why;
  if (activityAt > c.at) return `Something was noticed there at ${formatClock(activityAt)}`;
  if (passAt > c.at) return `A pass to it started at ${formatClock(passAt)}`;
  if (now >= c.at + CHECK_LASTS_MS) return "10 minutes passed";
  return null;
}

/** The answer for every area and bathroom of the school. `facilities` are the bathroom counts (engine.facilityViews). */
export function areaViews(world: World, facilities: Record<FacilityId, FacilityView>, now: number): AreaView[] {
  const { state, sim } = world;
  const simulated = sim.mode === "simulated";
  const paused = state.settings.simulationPaused || !state.settings.cameraFeedRunning;
  const passStart = new Map<string, number>();
  for (const p of state.passes) if (p.startedAt && p.startedAt > (passStart.get(p.destinationId) ?? 0)) passStart.set(p.destinationId, p.startedAt);

  const finish = (place: Pick<AreaView, "id" | "kind" | "name" | "floor" | "capacity">, e: Evidence): AreaView => {
    const { activityAt, ...rest } = e;
    const view: AreaView = { ...place, ...rest };
    const c = state.checks?.[place.id];
    if (!c) return view;
    const why = checkEnded(c, activityAt, passStart.get(place.id) ?? 0, now);
    if (why) {
      // A member of staff saw someone. That is as good as a sensor, for as long as a check would be.
      if (c.ended?.someone && now - c.ended.at < CHECK_LASTS_MS && view.status !== "occupied") return { ...view, status: "occupied", basis: `${c.ended.by} saw someone there at ${formatClock(c.ended.at)}.`, oldCheck: { by: c.by, at: c.at, why } };
      return { ...view, oldCheck: { by: c.by, at: c.at, why } };
    }
    const blind = rest.sources === 0 ? " Nothing watches it, so nobody would notice if someone went in after that." : rest.status === "unavailable" || rest.status === "unreliable" ? ` ${rest.basis} It may not notice if someone went in after that.` : "";
    return { ...view, status: "verified-empty", count: undefined, crowded: undefined, inView: undefined, basis: `${c.by} looked at ${formatClock(c.at)} and found nobody.${blind}`, check: { by: c.by, at: c.at, until: c.at + CHECK_LASTS_MS } };
  };

  const zoneOf = (areaId: string) => HALLWAY_ZONES.find((z) => z.areaId === areaId);
  const areas = AREAS.map((a) => {
    const place = { id: a.id, kind: a.kind, name: a.name, floor: a.floor, capacity: a.capacity };
    if (!simulated) return finish(place, areaEvidence((sim.live?.areas ?? []).filter((s) => s.areaId === a.id), now, a, sim.doorZero));
    const z = zoneOf(a.id);
    const zone = z && sim.zones?.[z.id];
    if (!zone) return finish(place, { status: "unknown", basis: "No camera or sensor watches this place.", sources: 0, activityAt: 0 });
    if (paused) return finish(place, { status: "unavailable", basis: "The simulated camera is paused.", sources: 1, activityAt: 0 });
    const n = zone.people.length;
    return finish(place, n ? { status: "occupied", basis: `About ${people(n)} noticed (simulated).`, count: n, inView: true, sources: 1, activityAt: zone.asOf } : { status: "unknown", basis: "Nobody is noticed right now. That doesn't prove it is empty.", sources: 1, activityAt: lastSeen(zone.crossings) });
  });
  const bathrooms = DESTINATIONS.filter((d) => d.facilityId && facilities[d.facilityId]).map((d) => finish({ id: d.id, kind: "bathroom", name: d.name, floor: d.floor, capacity: facilities[d.facilityId!].capacity }, bathroomEvidence(facilities[d.facilityId!], simulated)));
  return [...areas, ...bathrooms];
}

/** Demo: the start of the last minute in which someone came into view. */
const lastSeen = (crossings: { t: number; n: number }[]) => Math.max(0, ...crossings.filter((c) => c.n > 0).map((c) => c.t));

/**
 * Why this person may not mark a place verified empty, or null when they may.
 * It has to be one named person: an account that a substitute is using doesn't
 * say who went and looked.
 */
export function whyNotCheck(state: DemoState, role: Role): string | null {
  if (role === "student") return "Only staff can check a place.";
  if (role === "teacher") {
    if (!state.settings.permissions.teacherCheckAreas) return "At your school, administrators and hall monitors check places. You can still say that you see someone.";
    if (actorFor(state, role).role === "Substitute") return "A substitute is using this account, so RealPass can't tell who looked. Ask an administrator or hall monitor to check.";
  }
  return actorFor(state, role).name.trim() ? null : "Your account has no name, so a check would not say who looked.";
}

const STALE_SCREEN_MS = 30_000;

/**
 * What a screen may still show. A phone that lost its connection keeps the
 * last answer it got, and "verified empty" must not live on there.
 */
export function onScreen(v: AreaView, now: number, lastHeard: number): AreaView {
  if (now - lastHeard > STALE_SCREEN_MS) return { ...v, status: "unknown", basis: `This screen lost its connection at ${formatClock(lastHeard)}. What it knew before may be wrong now.`, count: undefined, crowded: undefined, check: undefined };
  if (v.check && now >= v.check.until) return { ...v, status: "unknown", basis: "The last check is more than 10 minutes old.", check: undefined, oldCheck: { by: v.check.by, at: v.check.at, why: "10 minutes passed" } };
  return v;
}
