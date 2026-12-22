/**
 * The school "engine": everything that happens on its own as time passes.
 * It is pure data in, data out, so it runs in two places:
 *
 *  - on the server (src/server), advanced on each request for a school, so
 *    every device sees the same school; and
 *  - in the browser for the offline preview (static export), where there is
 *    no server.
 *
 * Demo schools run a simulation: fictional background passes, simulated
 * camera counts, simulated AI alerts and scripted staff chat. Real schools
 * ("hardware" mode) run none of that: occupancy only changes when approved
 * doorway hardware reports anonymous counts (see ingestCount), and nothing is
 * invented.
 */
import { advanceFacility, buildFacilityDay, correctFacility, entriesInWindow, estimateConfidence, expectedEntries, newCountingDay, type Confidence, type FacilityRuntime } from "./facility";
import { aiStep } from "./ai";
import { CHECK_LASTS_MS, areaViews, type AreaView } from "./areas";
import type { CameraStatus } from "./edge-contract";
import { formatClock } from "./format";
import type { OccupancyReading } from "./auto-approval";
import { CHAT_SCRIPT, QUICK_REPLIES, staffRole } from "./chat-sim";
import { deviceFeed, facilityFeed, type LiveFeeds } from "./live";
import { congestionLevel } from "./passes";
import { resolvePolicy } from "./policy";
import { mulberry32, pick, skewed } from "./random";
import { reducer, type Action, type Actor } from "./reducer";
import { blockAt, countingDay, demandFactor, firstBell, lastBell, minuteOfDay } from "./schedule";
import { AREAS, CHAT_STAFF, FACILITIES, FLOOR_LABEL, HALLWAY_SENSORS, HALLWAY_ZONES, PERSONA, REASONS, STUDENTS, TEACHERS, bathroomsFor, getDestination, getFacility, getTeacher, localize } from "./school";
import type { CongestionLevel, CountEvent, DemoState, FacilityId, FacilityState, OccupancySample, SensorFeed, ZoneState } from "./types";
import { advanceZones, createZones, lingerMinutes, lingering } from "./zones";

const MIN = 60_000;
const MAX_EVENTS = 60;
/** Seed for a demo school's simulated morning before the demo opens. */
const DEMO_DAY_SEED = 1048;

export type SimMode = "simulated" | "hardware";

export interface SimState {
  mode: SimMode;
  facilities: Record<FacilityId, FacilityState>;
  /** Simulation ground truth. Null for real schools: a real counter never knows it. */
  runtime: Record<FacilityId, FacilityRuntime> | null;
  /** School ms of the last facility update. */
  lastTick: number;
  correctionSeq: number;
  /** Real ms each background loop last ran. */
  timers: { background: number; ai: number; chat: number };
  chat: { cursor: number; nextAt: number; queue: { at: number; author: string; text: string }[] };
  /** Last value of each monitoring signal, so alerts fire on change only. */
  signals: Record<string, string>;
  lastLogged: Partial<Record<FacilityId, number>>;
  /**
   * Simulated hallway camera watch areas (anonymous figures only). Demo schools
   * only; real schools have none until approved hardware exists. Optional so
   * records saved before watch areas existed still load.
   */
  zones?: Record<string, ZoneState>;
  /** What each room door (a drawn line of a camera) read when staff last found the room empty, and on which day. */
  doorZero?: Record<string, { n: number; day: string | null }>;
  /** How this school's devices are doing right now. Read for each request, never stored (lib/live.ts). */
  live?: LiveFeeds;
}

export interface World {
  state: DemoState;
  sim: SimState;
}

export interface FacilityView extends FacilityState {
  capacity: number;
  utilization: number;
  level: CongestionLevel;
  entriesLast30: number;
  expectedLast30: number;
  /** entriesLast30 / expectedLast30 (activity volume vs. this time of day) */
  volumeRatio: number;
  confidence: Confidence;
  feed: SensorFeed;
}

const emptyFacility = (id: FacilityId): FacilityState => ({ id, occupancy: 0, entriesToday: 0, exitsToday: 0, history: [], events: [], discrepancy: 0, adjustments: 0 });

export function createSim(state: DemoState, mode: SimMode, realNow: number, rnd: () => number = Math.random): SimState {
  const start = realNow + state.clockOffset;
  const facilities = {} as Record<FacilityId, FacilityState>;
  let runtime: Record<FacilityId, FacilityRuntime> | null = null;
  if (mode === "simulated") {
    runtime = {} as Record<FacilityId, FacilityRuntime>;
    // The same fictional morning every day, so the demo behaves the same on any date
    // (a seed taken from the date made some days show no unmatched-traffic alert).
    const rng = mulberry32(DEMO_DAY_SEED);
    for (const meta of FACILITIES) {
      const built = buildFacilityDay(meta, state.settings.facilityCapacity[meta.id], state.dayStart, start, rng);
      // Counters are zeroed at the start of each day.
      facilities[meta.id] = { ...built.state, lastCorrectionAt: state.dayStart };
      runtime[meta.id] = built.runtime;
    }
  } else {
    for (const meta of FACILITIES) facilities[meta.id] = emptyFacility(meta.id);
  }
  return {
    mode,
    facilities,
    runtime,
    lastTick: start,
    correctionSeq: 1,
    timers: { background: realNow, ai: realNow - 6000, chat: realNow },
    chat: { cursor: Math.floor(rnd() * CHAT_SCRIPT.length), nextAt: realNow + 45_000, queue: [] },
    signals: {},
    lastLogged: {},
    zones: mode === "simulated" ? createZones(start, rnd) : {},
  };
}

/* ------------------------------------------------------------------ */
/* Derived facility views                                              */
/* ------------------------------------------------------------------ */

export function facilityViews(state: DemoState, sim: SimState, now: number): Record<FacilityId, FacilityView> {
  const out = {} as Record<FacilityId, FacilityView>;
  const feedOn = sim.mode === "hardware" ? true : state.settings.cameraFeedRunning && !state.settings.simulationPaused;
  for (const meta of FACILITIES) {
    const f = sim.facilities[meta.id] ?? emptyFacility(meta.id);
    const capacity = state.settings.facilityCapacity[meta.id];
    const windowStart = now - 30 * MIN;
    const entriesLast30 = entriesInWindow(f.history, windowStart - (windowStart % MIN));
    const expectedLast30 = sim.mode === "hardware" ? 0 : expectedEntries(meta, windowStart, now);
    // A browser gets the sensor's status with the count. The server works it out here.
    const feed: SensorFeed = sim.mode === "simulated" ? "healthy" : (f.feed ?? facilityFeed(sim.live, meta.id, now));
    const confidence = estimateConfidence(f, now, feedOn, feed);
    out[meta.id] = {
      ...f,
      capacity,
      utilization: capacity ? (f.occupancy / capacity) * 100 : 0,
      level: congestionLevel(f.occupancy, capacity, state.settings),
      entriesLast30,
      expectedLast30,
      volumeRatio: expectedLast30 > 0 ? entriesLast30 / expectedLast30 : 1,
      confidence,
      feed,
    };
  }
  return out;
}

export function readingsFrom(views: Record<FacilityId, FacilityView>): Partial<Record<FacilityId, OccupancyReading>> {
  const r: Partial<Record<FacilityId, OccupancyReading>> = {};
  for (const meta of FACILITIES) r[meta.id] = { inside: views[meta.id].occupancy, capacity: views[meta.id].capacity, accuracy: views[meta.id].confidence.level };
  return r;
}

export function readings(world: World, now: number) {
  return readingsFrom(facilityViews(world.state, world.sim, now));
}

/** What can be said about every area and bathroom right now (lib/areas.ts). */
export const areasNow = (world: World, now: number): AreaView[] => areaViews(world, facilityViews(world.state, world.sim, now), now);

/* ------------------------------------------------------------------ */
/* Advancing time                                                      */
/* ------------------------------------------------------------------ */

const apply = (state: DemoState, actions: Action[]) => actions.reduce(reducer, state);

/**
 * Brings a school up to `realNow`: time rules (expiry, escalation), then, for
 * simulated schools, camera counts, background passes, AI alerts and chat.
 * Catch-up after a long gap is bounded; the simulation does not replay hours.
 */
export function step(input: World, realNow: number, rnd: () => number = Math.random): World {
  const world = startCountingDay(input, realNow + input.state.clockOffset);
  let state = world.state;
  let sim = world.sim;
  const t = realNow + state.clockOffset;
  state = reducer(state, { type: "TICK", now: t });

  if (sim.mode === "simulated") {
    sim = advanceWatchAreas(state, sim, t, rnd);
    sim = advanceFacilities(state, sim, t, rnd);
    const paused = state.settings.simulationPaused;
    if (!paused) {
      // Background activity: other classes request, get approved and return (every 5 s).
      if (realNow - sim.timers.background >= 5000) {
        const runs = Math.min(3, Math.floor((realNow - sim.timers.background) / 5000));
        for (let i = 0; i < runs && state.settings.backgroundActivity; i++) {
          state = apply(state, backgroundStep(state, t, readings({ state, sim }, t), rnd));
        }
        sim = { ...sim, timers: { ...sim.timers, background: realNow } };
      }
      // Simulated AI: anonymous hallway activity and unusual pass demand (every 10 s).
      if (realNow - sim.timers.ai >= 10_000) {
        if (state.settings.aiAlerts) state = apply(state, aiStep(state, t, rnd));
        sim = { ...sim, timers: { ...sim.timers, ai: realNow } };
      }
      // Teacher Chat: scripted staff messages and replies (every 3 s).
      if (realNow - sim.timers.chat >= 3000) {
        const r = chatStep(state, sim, realNow, t, rnd);
        state = r.state;
        sim = { ...r.sim, timers: { ...r.sim.timers, chat: realNow } };
      }
    } else {
      sim = { ...sim, timers: { background: realNow, ai: realNow, chat: realNow } };
    }
  }
  const mon = monitor(state, sim, t);
  return { state: apply(state, mon.actions), sim: mon.sim };
}

/** Hallway camera watch areas follow the same pause rules as the bathroom feeds. */
function advanceWatchAreas(state: DemoState, sim: SimState, t: number, rnd: () => number): SimState {
  if (!HALLWAY_ZONES.length || state.settings.simulationPaused || !state.settings.cameraFeedRunning) return sim;
  let zones = sim.zones ?? {};
  const has = HALLWAY_ZONES.every((z) => zones[z.id]);
  const from = has ? Math.min(...HALLWAY_ZONES.map((z) => zones[z.id].asOf)) : t;
  // The feed was paused while the rest of the school kept time: resume where
  // it stopped (figures keep the time they had) instead of replaying the gap.
  const gap = has && sim.lastTick - from > 3000 ? sim.lastTick - from : 0;
  if (gap) {
    const shifted: Record<string, ZoneState> = {};
    for (const [id, z] of Object.entries(zones)) shifted[id] = { ...z, asOf: z.asOf + gap, people: z.people.map((p) => ({ ...p, since: p.since + gap, leaveAt: p.leaveAt + gap })) };
    zones = shifted;
  }
  // Saved before watch areas existed: start from the usual opening picture.
  if (!has) return { ...sim, zones: createZones(t, rnd) };
  if (t - (from + gap) < 1500) return gap ? { ...sim, zones } : sim;
  return { ...sim, zones: advanceZones(zones, from + gap, t, rnd) };
}

function advanceFacilities(state: DemoState, sim: SimState, t: number, rnd: () => number): SimState {
  const settings = state.settings;
  if (!sim.runtime) return sim;
  if (settings.simulationPaused) return { ...sim, lastTick: t };
  if (!settings.cameraFeedRunning) {
    const facilities = { ...sim.facilities };
    for (const meta of FACILITIES) if (!facilities[meta.id].pausedSince) facilities[meta.id] = { ...facilities[meta.id], pausedSince: t };
    return { ...sim, facilities, lastTick: t };
  }
  const from = Math.max(sim.lastTick, t - 30 * MIN);
  if (t - from < 1500) return sim;
  const facilities = { ...sim.facilities };
  const runtime = { ...sim.runtime };
  for (const meta of FACILITIES) {
    const base = sim.facilities[meta.id].pausedSince ? { ...sim.facilities[meta.id], pausedSince: undefined } : sim.facilities[meta.id];
    const r = advanceFacility(base, sim.runtime[meta.id], meta, settings.facilityCapacity[meta.id], from, t, rnd, true);
    facilities[meta.id] = r.state;
    runtime[meta.id] = r.runtime;
  }
  return { ...sim, facilities, runtime, lastTick: t };
}

/** Simulated students in other classes and Mr. Okafor's class (demo schools only). */
function backgroundStep(s: DemoState, now: number, rd: Partial<Record<FacilityId, OccupancyReading>>, rnd: () => number): Action[] {
  const out: Action[] = [];

  for (const p of s.passes) {
    if (p.status !== "active" || p.studentId === PERSONA.studentId || !p.startedAt || !p.plannedMinutes) continue;
    if (now - p.startedAt >= p.plannedMinutes * MIN) {
      out.push({ type: "RETURN", now, passId: p.id, by: "student", autoVerify: p.teacherId !== PERSONA.teacherId });
    }
  }

  const busy = new Set(s.passes.filter((p) => p.status === "active" || p.status === "pending").map((p) => p.studentId));
  const minute = minuteOfDay(now);
  if (minute >= lastBell()) return out;
  const allowed = (studentId: string, destId: string) => resolvePolicy(s, studentId, destId, now).requestBlocks.length === 0;

  const target = Math.round(7 + 4 * Math.min(1.6, demandFactor(minute)));
  const outNow = s.passes.filter((p) => (p.status === "active" || p.status === "pending") && p.teacherId !== PERSONA.teacherId).length;
  if (outNow < target && rnd() < 0.5) {
    const candidates = STUDENTS.filter((st) => st.teacherId !== PERSONA.teacherId && !busy.has(st.id));
    if (candidates.length) {
      const student = pick(rnd, candidates);
      const destId = rnd() < 0.6 ? pick(rnd, bathroomsFor(student.id)) : pick(rnd, ["nurse", "office", "library", "counseling"]);
      const dest = getDestination(destId);
      if (allowed(student.id, destId)) {
        const limit = resolvePolicy(s, student.id, destId, now).timeLimitMin;
        const typical = dest.kind === "bathroom" ? 5 : dest.kind === "nurse" ? 14 : dest.kind === "office" ? 7 : dest.kind === "counseling" ? 15 : 17;
        // about one in six simulated passes runs over its limit
        const planned = rnd() < 0.17 ? limit + 1 + rnd() * 8 : Math.min(limit - 0.5, Math.max(1.5, skewed(rnd, typical, 0.3)));
        out.push({
          type: "REQUEST",
          now,
          studentId: student.id,
          destinationId: destId,
          reason: pick(rnd, REASONS[dest.kind]),
          autoDecideAt: now + (12 + rnd() * 35) * 1000,
          plannedMinutes: planned,
          simOutcome: rnd() < 0.92 ? "approve" : "deny",
          occupancy: rd[destId as FacilityId],
        });
        busy.add(student.id);
      }
    }
  }

  // The demo teacher's class occasionally sends a new request for the tester to handle.
  const classPending = s.passes.filter((p) => p.status === "pending" && p.teacherId === PERSONA.teacherId && p.studentId !== PERSONA.studentId).length;
  if (classPending === 0 && rnd() < 0.16) {
    const candidates = STUDENTS.filter((st) => st.teacherId === PERSONA.teacherId && st.id !== PERSONA.studentId && !busy.has(st.id));
    if (candidates.length) {
      const student = pick(rnd, candidates);
      const destId = rnd() < 0.65 ? pick(rnd, bathroomsFor(student.id)) : pick(rnd, ["library", "nurse", "office"]);
      const dest = getDestination(destId);
      if (allowed(student.id, destId)) {
        out.push({
          type: "REQUEST",
          now,
          studentId: student.id,
          destinationId: destId,
          reason: pick(rnd, REASONS[dest.kind]),
          plannedMinutes: Math.max(2, skewed(rnd, dest.kind === "bathroom" ? 5 : 12, 0.3)),
          occupancy: rd[destId as FacilityId],
        });
      }
    }
  }

  // Other teachers confirm their students' returns after a short while.
  for (const p of s.passes) {
    if (p.status === "returned" && p.returnVerified === false && p.teacherId !== PERSONA.teacherId && p.endedAt && now - p.endedAt > 2 * MIN) {
      const tid = p.teacherId;
      out.push({ type: "VERIFY", now, passId: p.id, actor: { name: s.coverage.find((c) => c.teacherId === tid)?.substitute ?? getTeacher(tid).displayName, role: "Teacher" } });
    }
  }
  return out;
}

function chatStep(state: DemoState, sim: SimState, real: number, t: number, rnd: () => number): World {
  const due = sim.chat.queue.filter((m) => m.at <= real);
  const queue = sim.chat.queue.filter((m) => m.at > real);
  let next = state;
  for (const m of due) next = reducer(next, { type: "CHAT_SEND", now: t, author: m.author, authorRole: staffRole(m.author), text: m.text, simulated: true });
  let { cursor, nextAt } = sim.chat;
  if (real >= nextAt && minuteOfDay(t) < lastBell()) {
    const msg = CHAT_SCRIPT[cursor % CHAT_SCRIPT.length];
    cursor += 1;
    const author = localize(msg.author);
    next = reducer(next, { type: "CHAT_SEND", now: t, author, authorRole: staffRole(author), text: localize(msg.text), simulated: true });
    if (msg.reply) queue.push({ at: real + 12_000 + rnd() * 15_000, author: localize(msg.reply.author), text: localize(msg.reply.text) });
    nextAt = real + 100_000 + rnd() * 110_000;
  }
  return { state: next, sim: { ...sim, chat: { cursor, nextAt, queue } } };
}

/** Someone usually answers a staff message within half a minute (demo schools). */
export function queueChatReply(sim: SimState, me: string, real: number, rnd: () => number = Math.random): SimState {
  if (sim.mode !== "simulated" || rnd() >= 0.7) return sim;
  const others = CHAT_STAFF.map((c) => c.name).filter((n) => n !== me);
  if (!others.length) return sim;
  return { ...sim, chat: { ...sim.chat, queue: [...sim.chat.queue, { at: real + 8000 + rnd() * 14_000, author: pick(rnd, others), text: pick(rnd, QUICK_REPLIES) }] } };
}

/** A nearby (fictional) teacher answers "can someone check?" (demo schools). */
export function queueCheckReply(sim: SimState, me: string, floor: number, real: number, rnd: () => number = Math.random): SimState {
  if (sim.mode !== "simulated") return sim;
  const nearby = TEACHERS.filter((x) => x.floor === floor).map((x) => x.displayName).filter((n) => n !== me);
  if (!nearby.length) return sim;
  return { ...sim, chat: { ...sim.chat, queue: [...sim.chat.queue, { at: real + 9000 + rnd() * 9000, author: pick(rnd, nearby), text: "On my way. I'll report back." }] } };
}

/** Text and place for an "ask staff to check" chat message. Anonymous: never names a student. */
export function checkRequest(state: DemoState, alertId: string): { text: string; floor: number } | null {
  const a = state.alerts.find((x) => x.id === alertId);
  if (!a) return null;
  const watch = HALLWAY_ZONES.find((z) => z.id === a.zoneId);
  if (watch) {
    return {
      text: `Can someone on the ${FLOOR_LABEL[watch.floor].toLowerCase()} take a quick walk by this spot: ${watch.name} (${watch.id})? A simulated hallway camera shows people have stayed ${watch.area} for a while during class (anonymous count, nobody identified). Please ask anyone there for their pass code.`,
      floor: watch.floor,
    };
  }
  if (a.type === "area-crowded") return { text: `Can someone take a look? ${a.title}. ${a.detail} (Anonymous count, nobody identified.)`, floor: 0 };
  const zone = HALLWAY_SENSORS.find((z) => z.id === a.sensorId);
  const place = zone ? `the ${zone.area}` : a.facilityId ? `the hallway outside the ${getFacility(a.facilityId).name.toLowerCase()}` : a.destinationId ? `the ${getDestination(a.destinationId).name.toLowerCase()}` : "the hallway";
  const floor = zone?.floor ?? (a.facilityId ? getFacility(a.facilityId).floor : 2);
  const text = zone
    ? `Can someone near ${place} take a quick walk by? RealPass flagged unusual hallway activity there (anonymous counts, no students identified).`
    : `Can someone check ${place}? RealPass shows it's busier than usual.`;
  return { text, floor };
}

/* ------------------------------------------------------------------ */
/* Monitoring alerts (anonymous counts only)                           */
/* ------------------------------------------------------------------ */

/** How long an area must stay over its limit before anyone is told. */
const CROWD_LASTS_MS = MIN;
const CAMERA_TROUBLE: Partial<Record<CameraStatus, [title: string, detail: string]>> = {
  offline: ["stopped sending", "Check its power and network."],
  degraded: ["sends a poor picture", "It arrives too slowly or keeps breaking off."],
  obstructed: ["looks blocked", "Something may be in front of it."],
  moved: ["seems to have been turned", "It no longer shows what was set up."],
  dark: ["is too dark", "The lights may be off, or it may be covered."],
  frozen: ["shows a frozen picture", "The camera sends the same picture again and again."],
};

function monitor(state: DemoState, sim: SimState, now: number): { actions: Action[]; sim: SimState } {
  const actions: Action[] = [];
  const signals = { ...sim.signals };
  const lastLogged = { ...sim.lastLogged };
  const views = facilityViews(state, sim, now);
  const signal = (key: string, value: string, onChange: () => void) => {
    if (signals[key] === value) return;
    signals[key] = value;
    onChange();
  };

  // Bathroom passes started in the last 30 minutes vs. today's usual 30-minute rate.
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
  const dayStart = midnight + firstBell() * MIN;
  const spans = Math.max(1, (now - dayStart) / (30 * MIN));
  const passStarts: Partial<Record<FacilityId, { last30: number; usual30: number }>> = {};
  for (const meta of FACILITIES) {
    let last30 = 0;
    let today = 0;
    for (const p of state.passes) {
      if (p.destinationId !== meta.id || !p.startedAt || p.startedAt < dayStart || p.startedAt > now) continue;
      today++;
      if (p.startedAt >= now - 30 * MIN) last30++;
    }
    passStarts[meta.id] = { last30, usual30: today / spans };
  }

  const simulated = sim.mode === "simulated";
  const running = simulated ? state.settings.cameraFeedRunning : true;
  if (simulated) {
    signal("feed", running ? "on" : "off", () =>
      actions.push(
        running
          ? { type: "RESOLVE_ALERT", now, key: "feed-paused", note: "Simulated sensors resumed" }
          : {
              type: "UPSERT_ALERT",
              now,
              spec: { key: "feed-paused", type: "feed-paused", severity: "warning", scope: "admin", source: "system", title: "Simulated sensors paused", detail: "Occupancy estimates are frozen until the simulated sensors resume.", why: "Someone paused the simulated sensors in Bathrooms, Hallway Intelligence or Settings." },
            },
      ),
    );
  }

  for (const meta of FACILITIES) {
    const v = views[meta.id];
    // Real schools without a reporting sensor have nothing to monitor.
    if (!simulated && v.feed === "none") continue;
    const trusted = running && (v.confidence.level === "high" || v.confidence.level === "medium");
    const trafficUp = simulated && v.volumeRatio >= 1.5 && v.entriesLast30 >= 8;
    const passesLast30 = passStarts[meta.id]?.last30 ?? 0;
    const passesUsual = passStarts[meta.id]?.usual30 ?? 0;
    const explained = passesLast30 >= Math.max(2, passesUsual * 1.2) && passesLast30 >= v.entriesLast30 * 0.6;
    const hot = v.level === "congested" || (trafficUp && explained);
    const calm = v.level === "normal" && v.volumeRatio < 1.3;
    const source = simulated ? "Simulated entrance counts" : "Anonymous doorway counts";
    signal(`activity:${meta.id}`, hot ? "hot" : calm ? "calm" : "mid", () => {
      if (hot) {
        actions.push({
          type: "UPSERT_ALERT",
          now,
          spec: {
            key: `congestion:${meta.id}`,
            type: "bathroom-activity",
            severity: "warning",
            scope: "admin",
            source: "anonymous-sensors",
            facilityId: meta.id,
            destinationId: meta.id,
            title: "Bathroom congestion",
            detail: `${meta.name} is experiencing higher-than-normal activity.`,
            why: `${source} show about ${v.occupancy} of ${v.capacity} people inside and ${v.entriesLast30} entries in the last 30 minutes${simulated ? ` (usually about ${Math.max(1, Math.round(v.expectedLast30))})` : ""}. This comes from anonymous counts at the entrance, not from student passes.`,
          },
        });
        if (now - (lastLogged[meta.id] ?? 0) > 4 * MIN) {
          lastLogged[meta.id] = now;
          actions.push({ type: "LOG", event: { at: now, kind: "facility", facilityId: meta.id, text: `${meta.name} busier than normal (${v.occupancy} of ${v.capacity} estimated)` } });
        }
      } else if (calm) {
        actions.push({ type: "RESOLVE_ALERT", now, key: `congestion:${meta.id}`, note: "Activity back to normal" });
      }
    });
    // Unusual hallway traffic (no matching passes): entrance counts well above normal while
    // bathroom passes are not. Only from trusted counts, never linked to a
    // student, always a reviewable alert and never an accusation.
    const mismatch = trusted && trafficUp && !explained;
    const settled = !running || v.volumeRatio < 1.25 || explained;
    signal(`mismatch:${meta.id}`, mismatch ? "yes" : settled ? "no" : "mid", () => {
      if (mismatch) {
        actions.push({
          type: "UPSERT_ALERT",
          now,
          spec: {
            key: `discrepancy:${meta.id}`,
            type: "pass-discrepancy",
            severity: "info",
            scope: "admin",
            source: "anonymous-sensors",
            facilityId: meta.id,
            destinationId: meta.id,
            title: "Unusual hallway traffic",
            detail: `Observed traffic does not match expected pass activity at the ${meta.name.toLowerCase()}: ${v.entriesLast30} entrance crossings in 30 minutes, but only ${passesLast30} bathroom ${passesLast30 === 1 ? "pass" : "passes"} started there.`,
            why: `Anonymous entrance counts are about ${Math.round(v.volumeRatio * 10) / 10}× the usual for this time of day, while bathroom passes to this bathroom are not up the same way. Gaps like this have ordinary causes too: staff, visitors, or students from another bathroom. Nobody is identified and this is not evidence that any student is skipping. A staff member can look in on the hallway and ask students to show their pass code.`,
          },
        });
      } else if (settled) {
        actions.push({ type: "RESOLVE_ALERT", now, key: `discrepancy:${meta.id}`, note: "Entrance traffic and passes line up again" });
      }
    });
    // A sensor that stopped is a repair, not a miscount: it gets its own alert, below.
    if (running && v.feed !== "offline") {
      const unreliable = v.confidence.level === "low" || v.confidence.level === "insufficient";
      signal(`conf:${meta.id}`, unreliable ? "bad" : "ok", () =>
        actions.push(
          unreliable
            ? {
                type: "UPSERT_ALERT",
                now,
                spec: {
                  key: `occupancy:${meta.id}`,
                  type: "occupancy-unreliable",
                  severity: "info",
                  scope: "admin",
                  facilityId: meta.id,
                  destinationId: meta.id,
                  source: "anonymous-sensors",
                  title: `${meta.name} count may be off`,
                  detail: `${v.confidence.reasons.join(". ")}.`,
                  why: "Entry and exit counts stopped adding up, so the estimate was adjusted. A quick staff walkthrough count can correct it.",
                },
              }
            : { type: "RESOLVE_ALERT", now, key: `occupancy:${meta.id}`, note: "Estimate reconciles again" },
        ),
      );
    }
  }

  // Staff checks that stopped counting are written down, so they can't come back.
  const checks = Object.keys(state.checks ?? {});
  if (checks.length) {
    for (const v of areaViews({ state, sim }, views, now)) {
      if (v.oldCheck && !state.checks![v.id].ended) actions.push({ type: "END_CHECK", now, areaId: v.id, why: v.oldCheck.why });
    }
    const before = now - 6 * CHECK_LASTS_MS;
    if (!state.secure && Object.values(state.checks!).some((c) => Math.max(c.at, c.ended?.at ?? 0) < before)) actions.push({ type: "FORGET_CHECKS", before });
  }

  for (const c of sim.live?.cameras ?? []) {
    // A silent gateway has its own alert. Its cameras are not each a problem of their own.
    const silent = deviceFeed(c.device, now) !== "healthy" && deviceFeed(c.device, now) !== "catching-up";
    if (silent) continue;
    signal(`camera:${c.id}`, c.status, () => {
      const [title, detail] = CAMERA_TROUBLE[c.status] ?? [];
      actions.push(
        title
          ? {
              type: "UPSERT_ALERT",
              now,
              spec: { key: `camera:${c.id}`, type: "camera-problem", severity: "warning", scope: "admin", source: "system", title: `${c.name} ${title}`, detail: `${detail} What it watches now shows as unavailable or unreliable, not as empty.`, why: "The gateway at your school checks each camera's signal. It compares brightness, sharpness and position with how the camera usually looks. It keeps no pictures." },
            }
          : { type: "RESOLVE_ALERT", now, key: `camera:${c.id}`, note: "The camera works again" },
      );
    });
  }

  for (const s of sim.live?.areas ?? []) {
    const area = AREAS.find((a) => a.id === s.areaId);
    if (!area?.capacity) continue;
    const fresh = s.at !== null && now - s.at < 3 * MIN;
    const crowded = fresh && s.crowdedSince !== null && now - s.crowdedSince >= CROWD_LASTS_MS;
    signal(`crowd:${s.zoneId}`, crowded ? "yes" : fresh && s.crowdedSince === null ? "no" : (signals[`crowd:${s.zoneId}`] ?? "no"), () =>
      actions.push(
        crowded
          ? {
              type: "UPSERT_ALERT",
              now,
              spec: { key: `crowd:${s.zoneId}`, type: "area-crowded", severity: "warning", scope: "admin", source: "anonymous-sensors", title: `${area.name} is crowded`, detail: `About ${s.occupancy} people for at least a minute. Your limit is ${area.capacity}.`, why: "A camera counts anonymous figures in this area. It doesn't know who anyone is or why they are there. Please have someone take a look." },
            }
          : { type: "RESOLVE_ALERT", now, key: `crowd:${s.zoneId}`, note: "Below the limit again" },
      ),
    );
  }

  for (const d of sim.live?.devices ?? []) {
    const state = deviceFeed(d, now);
    signal(`device:${d.id}`, state === "offline" ? "off" : "on", () =>
      actions.push(
        state === "offline"
          ? {
              type: "UPSERT_ALERT",
              now,
              spec: {
                key: `device:${d.id}`,
                type: "sensor-offline",
                severity: "warning",
                scope: "admin",
                source: "system",
                facilityId: d.facilityIds.length === 1 ? d.facilityIds[0] : undefined,
                title: `${d.name} stopped reporting`,
                detail: `Last heard from at ${formatClock(Math.max(d.heartbeatAt ?? 0, d.lastSeenAt ?? 0))}. What it watches now shows as unavailable, not as empty.`,
                why: "This device normally says every minute that it is working. It has been silent for more than 3 minutes. Check its power and network.",
              },
            }
          : { type: "RESOLVE_ALERT", now, key: `device:${d.id}`, note: "Reporting again" },
      ),
    );
  }

  // Hallway camera watch areas: anonymous figures that stay during class.
  if (simulated && running && HALLWAY_ZONES.length) {
    const block = blockAt(now);
    const limit = lingerMinutes(state.settings);
    for (const zone of HALLWAY_ZONES) {
      const key = `linger:${zone.id}`;
      const stay = block.kind === "class" ? lingering(sim.zones?.[zone.id], limit) : [];
      const wasQuiet = (signals[key] ?? "none") === "none";
      signal(key, stay.length ? `n${stay.length}` : "none", () => {
        if (!stay.length) {
          actions.push({ type: "RESOLVE_ALERT", now, key, note: block.kind === "class" ? "Nobody stays in the area any more (simulated camera)" : "Class period ended" });
          return;
        }
        // A new group raises an alert; a changing count only updates one still open,
        // so an alert someone marked reviewed is not reopened for the same people.
        if (!wasQuiet && !state.alerts.some((a) => a.key === key && a.status !== "resolved")) return;
        const n = stay.length;
        const passes = state.passes.filter((p) => p.status === "active" && (getDestination(p.destinationId)?.floor === zone.floor || getTeacher(p.teacherId)?.floor === zone.floor)).length;
        actions.push({
          type: "UPSERT_ALERT",
          now,
          spec: {
            key,
            type: "area-lingering",
            severity: "info",
            scope: "admin",
            source: "anonymous-sensors",
            zoneId: zone.id,
            title: "People staying in an area during class",
            detail: `${n} ${n === 1 ? "person has" : "people have"} stayed ${zone.area} for ${limit}+ minutes during ${block.label}. Active passes that leave from or go to the ${FLOOR_LABEL[zone.floor].toLowerCase()} right now: ${passes}.`,
            why: `A simulated hallway camera counts anonymous figures in this watch area and times how long each stays. It can't tell who anyone is, or whether they are students, staff or visitors, and passes don't record where a student is at any moment, so this is not evidence that anyone is skipping. A staff member can take a quick walk by and ask any student there to show their pass code. An administrator sets the ${limit}-minute limit in Hallway Intelligence or Settings → Bathrooms.`,
          },
        });
      });
    }
  }
  return { actions, sim: { ...sim, signals, lastLogged } };
}

/* ------------------------------------------------------------------ */
/* Staff and hardware inputs                                           */
/* ------------------------------------------------------------------ */

/** Simulated hallway walkthrough: what a staff member would count right now (demo only). */
export function walkthrough(sim: SimState, id: FacilityId): number | null {
  return sim.runtime ? Math.max(0, sim.runtime[id].trueOccupancy) : null;
}

/** Staff-observed count replaces the estimate. Logged in the change history by the caller. */
export function correctOccupancy(world: World, id: FacilityId, observed: number, reason: string, actor: Actor, now: number): World {
  const before = world.sim.facilities[id].occupancy;
  const sim: SimState = {
    ...world.sim,
    correctionSeq: world.sim.correctionSeq + 1,
    facilities: { ...world.sim.facilities, [id]: correctFacility(world.sim.facilities[id], observed, now, world.sim.correctionSeq) },
  };
  if (sim.runtime) sim.runtime = { ...sim.runtime };
  let state = reducer(world.state, {
    type: "AUDIT",
    now,
    actor,
    entry: { action: "occupancy.corrected", target: getFacility(id).name, destinationId: id, prev: `${before} estimated`, next: `${observed} observed`, reason },
  });
  state = reducer(state, { type: "LOG", event: { at: now, kind: "facility", facilityId: id, text: `${getFacility(id).name} estimate corrected to ${observed} by ${actor.name}` } });
  return { state, sim };
}

/**
 * A named member of staff went there, looked, and found nobody. That beats
 * any running count, so counts at the doors start again from zero.
 */
export function checkArea(world: World, place: AreaView, actor: Actor, now: number): World {
  let next = world;
  if (place.kind === "bathroom" && (world.sim.facilities[place.id]?.occupancy ?? 0) > 0) next = correctOccupancy(next, place.id, 0, "Staff looked and found nobody", actor, now);
  const doors = (world.sim.live?.areas ?? []).filter((s) => s.areaId === place.id && s.kind === "doors");
  if (doors.length) next = { ...next, sim: { ...next.sim, doorZero: { ...next.sim.doorZero, ...Object.fromEntries(doors.map((s) => [s.zoneId, { n: s.occupancy, day: s.day }])) } } };
  return { ...next, state: reducer(next.state, { type: "CHECK_AREA", now, actor, areaId: place.id, name: place.name }) };
}

/** One anonymous crossing from a doorway sensor: a direction and a time. No image, no identity. */
export interface Crossing {
  /** Unique at this school. Also the key it is stored under. */
  id: string;
  direction: "entry" | "exit";
  at: number;
}

/**
 * Adds one crossing to a bathroom's count. Crossings may arrive late and out
 * of order (a sensor sends what it stored while it was offline):
 *
 *  - From an earlier counting day: nothing here changes. It is only stored.
 *  - From before staff last set the count: it goes into today's totals, but
 *    what the person counted stands.
 *  - Otherwise it counts. The number inside is a running total, so late ones
 *    still end up in the right number.
 *
 * The count can never go below zero. Impossible counts are reconciled and
 * lower the accuracy rating.
 */
export function ingestCount(f: FacilityState, c: Crossing, capacity: number, receivedAt = c.at): FacilityState {
  if (f.dayBegan !== undefined && c.at < f.dayBegan) return f;
  const step = c.direction === "entry" ? 1 : -1;
  const counts = f.lastCorrectionAt === undefined || c.at > f.lastCorrectionAt;
  let occupancy = f.occupancy + (counts ? step : 0);
  let { adjustments, discrepancy, lastAdjustmentAt } = f;
  const most = Math.max(1, capacity) * 3;
  if (occupancy < 0 || occupancy > most) {
    occupancy = Math.max(0, Math.min(most, occupancy));
    adjustments += 1;
    discrepancy += 1;
    lastAdjustmentAt = c.at;
  }
  const moved = occupancy - f.occupancy;
  const event: CountEvent = { id: c.id, at: c.at, facilityId: f.id, direction: c.direction, occupancyAfter: occupancy };
  const t = c.at - (c.at % MIN);
  const entry = c.direction === "entry" ? 1 : 0;
  // Minutes in order. A late crossing goes into its own minute and shifts the ones after it.
  const history = f.history.map((s) => (s.t > t && moved ? { ...s, occupancy: Math.max(0, s.occupancy + moved) } : s));
  const at = history.findLastIndex((s) => s.t <= t);
  const here = at >= 0 && history[at].t === t ? history[at] : null;
  const sample: OccupancySample = { t, occupancy: at === history.length - 1 ? occupancy : Math.max(0, (history[at]?.occupancy ?? 0) + moved), entries: (here?.entries ?? 0) + entry, exits: (here?.exits ?? 0) + 1 - entry, baseline: 0 };
  if (here) history[at] = sample;
  else history.splice(at + 1, 0, sample);
  return {
    ...f,
    occupancy,
    entriesToday: f.entriesToday + entry,
    exitsToday: f.exitsToday + 1 - entry,
    history: history.slice(-900),
    events: [event, ...f.events].sort((a, b) => b.at - a.at).slice(0, MAX_EVENTS),
    adjustments,
    discrepancy,
    lastAdjustmentAt,
    pausedSince: undefined,
    seenAt: Math.max(f.seenAt ?? 0, noticedAt(c.at, receivedAt)),
  };
}

/**
 * When something counts as noticed, for a staff check. Clocks differ a little,
 * so an event from just before a check, that arrives just after it, ends the
 * check. One from an hour ago does not.
 */
export const noticedAt = (at: number, receivedAt: number) => Math.min(receivedAt, at + 2 * MIN);

/** Starts the counts again when a new counting day begins (real schools). Demo schools start a new day by themselves. */
export function startCountingDay(world: World, now: number): World {
  if (world.sim.mode !== "hardware") return world;
  const day = countingDay(world.state.settings.schedule, now);
  const stale = FACILITIES.filter((m) => (world.sim.facilities[m.id] ?? emptyFacility(m.id)).day !== day.key);
  if (!stale.length) return world;
  const facilities = { ...world.sim.facilities };
  let state = world.state;
  for (const m of stale) {
    const before = facilities[m.id];
    facilities[m.id] = newCountingDay(before ?? emptyFacility(m.id), day);
    if (before?.day && before.occupancy > 0) state = reducer(state, { type: "LOG", event: { at: now, kind: "facility", facilityId: m.id, text: `${m.name} count restarted for a new day (it still showed ${before.occupancy})` } });
  }
  return { state, sim: { ...world.sim, facilities } };
}
