"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { buildFacilityDay, advanceFacility, entriesInWindow, expectedEntries, type FacilityRuntime } from "@/lib/facility";
import { congestionLevel, policyFor } from "@/lib/passes";
import { mulberry32, pick, skewed } from "@/lib/random";
import { reducer, type Action } from "@/lib/reducer";
import { LAST_BELL, demandFactor, minuteOfDay } from "@/lib/schedule";
import { DESTINATIONS, FACILITIES, PERSONA, REASONS, STUDENTS, getDestination, getFacility } from "@/lib/school";
import { STATE_VERSION, createInitialState } from "@/lib/seed";
import type { CongestionLevel, DemoState, DestinationPolicy, FacilityId, FacilityState, Role, Settings } from "@/lib/types";

const STORAGE_KEY = "passsmart-demo";
const MIN = 60_000;

/* ------------------------------------------------------------------ */
/* Persistence (best effort: storage may be unavailable in a sandbox)  */
/* ------------------------------------------------------------------ */

function loadOrCreate(): DemoState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { savedAt: number; state: DemoState };
      const fresh = Date.now() - saved.savedAt < 3 * 60 * MIN;
      const schoolNow = Date.now() + saved.state.clockOffset;
      if (saved.state.version === STATE_VERSION && fresh && minuteOfDay(schoolNow) < LAST_BELL - 5) {
        return saved.state;
      }
    }
  } catch {
    /* ignore corrupt or unavailable storage */
  }
  return createInitialState();
}

function persist(state: DemoState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), state }));
  } catch {
    /* storage unavailable: demo still works for this session */
  }
}

/* ------------------------------------------------------------------ */
/* Contexts                                                            */
/* ------------------------------------------------------------------ */

export interface DemoActions {
  setRole: (role: Role) => void;
  requestPass: (destinationId: string, reason: string, note?: string) => void;
  approve: (passId: string) => void;
  deny: (passId: string, reason: string) => void;
  cancel: (passId: string) => void;
  returnPass: (passId: string) => void;
  endPass: (passId: string) => void;
  verify: (passId: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  updatePolicy: (destinationId: string, patch: Partial<DestinationPolicy>) => void;
  reset: () => void;
  visit: (key: string) => void;
  schoolNow: () => number;
}

interface DemoContextValue {
  state: DemoState;
  actions: DemoActions;
}

const DemoContext = createContext<DemoContextValue | null>(null);
const ClockContext = createContext<number>(0);

export interface FacilityView extends FacilityState {
  capacity: number;
  utilization: number;
  level: CongestionLevel;
  entriesLast30: number;
  expectedLast30: number;
  /** entriesLast30 / expectedLast30 (activity volume vs. this time of day) */
  volumeRatio: number;
}

const FacilityContext = createContext<Record<FacilityId, FacilityView> | null>(null);

export function useDemo() {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error("useDemo must be used inside <DemoProvider>");
  return ctx;
}

/** Simulated school-clock time, updated every second. */
export function useNow() {
  return useContext(ClockContext);
}

export function useFacilities() {
  const ctx = useContext(FacilityContext);
  if (!ctx) throw new Error("useFacilities must be used inside <DemoProvider>");
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Provider                                                            */
/* ------------------------------------------------------------------ */

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadOrCreate);
  const stateRef = useRef(state);
  const [now, setNow] = useState(() => Date.now() + state.clockOffset);

  useEffect(() => {
    stateRef.current = state;
    persist(state);
  }, [state]);

  // One clock for the whole app; the reducer applies time-based rules.
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now() + stateRef.current.clockOffset;
      setNow(t);
      dispatch({ type: "TICK", now: t });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const schoolNow = useCallback(() => Date.now() + stateRef.current.clockOffset, []);

  // Background activity: other classes request, get approved and return.
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = stateRef.current;
      if (!s.settings.backgroundActivity) return;
      const t = Date.now() + s.clockOffset;
      for (const a of backgroundStep(s, t)) dispatch(a);
    }, 5000);
    return () => window.clearInterval(id);
  }, []);

  const actions = useMemo<DemoActions>(() => {
    const by = () => (stateRef.current.role === "admin" ? "admin" : "teacher") as "admin" | "teacher";
    return {
      schoolNow,
      setRole: (role) => dispatch({ type: "SET_ROLE", role }),
      requestPass: (destinationId, reason, note) => {
        const t = schoolNow();
        const secs = stateRef.current.settings.autoDecideSeconds;
        dispatch({
          type: "REQUEST",
          now: t,
          studentId: PERSONA.studentId,
          destinationId,
          reason,
          note,
          autoDecideAt: secs > 0 ? t + secs * 1000 : undefined,
        });
      },
      approve: (passId) => dispatch({ type: "DECIDE", now: schoolNow(), passId, approve: true, by: by() }),
      deny: (passId, reason) => dispatch({ type: "DECIDE", now: schoolNow(), passId, approve: false, by: by(), reason }),
      cancel: (passId) => dispatch({ type: "CANCEL", now: schoolNow(), passId }),
      returnPass: (passId) => dispatch({ type: "RETURN", now: schoolNow(), passId, by: "student" }),
      endPass: (passId) => dispatch({ type: "RETURN", now: schoolNow(), passId, by: by() }),
      verify: (passId) => dispatch({ type: "VERIFY", now: schoolNow(), passId, by: by() }),
      updateSettings: (patch) => dispatch({ type: "UPDATE_SETTINGS", patch }),
      updatePolicy: (destinationId, patch) => dispatch({ type: "UPDATE_POLICY", destinationId, patch }),
      visit: (key) => dispatch({ type: "VISIT", key }),
      reset: () => {
        const fresh = createInitialState();
        fresh.role = stateRef.current.role;
        stateRef.current = fresh;
        setNow(Date.now() + fresh.clockOffset);
        dispatch({ type: "REPLACE", state: fresh });
      },
    };
  }, [schoolNow]);

  const value = useMemo(() => ({ state, actions }), [state, actions]);

  return (
    <DemoContext.Provider value={value}>
      <ClockContext.Provider value={now}>
        <FacilityProvider key={state.sessionId} dispatch={dispatch}>
          {children}
        </FacilityProvider>
      </ClockContext.Provider>
    </DemoContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Background school activity                                          */
/* ------------------------------------------------------------------ */

function backgroundStep(s: DemoState, now: number): Action[] {
  const out: Action[] = [];
  const rnd = Math.random;

  // Simulated students come back when their planned time is up.
  for (const p of s.passes) {
    if (p.status !== "active" || p.studentId === PERSONA.studentId || !p.startedAt || !p.plannedMinutes) continue;
    if (now - p.startedAt >= p.plannedMinutes * MIN) {
      out.push({ type: "RETURN", now, passId: p.id, by: "student", autoVerify: p.teacherId !== PERSONA.teacherId });
    }
  }

  const busy = new Set(s.passes.filter((p) => p.status === "active" || p.status === "pending").map((p) => p.studentId));
  const minute = minuteOfDay(now);
  const inSchool = minute < LAST_BELL;
  if (!inSchool) return out;

  // Keep school-wide movement at a realistic level for the time of day.
  const target = Math.round(7 + 4 * Math.min(1.6, demandFactor(minute)));
  const outNow = s.passes.filter((p) => (p.status === "active" || p.status === "pending") && p.teacherId !== PERSONA.teacherId).length;
  if (outNow < target && rnd() < 0.5) {
    const candidates = STUDENTS.filter((st) => st.teacherId !== PERSONA.teacherId && !busy.has(st.id));
    if (candidates.length) {
      const student = pick(rnd, candidates);
      const destId = pick(rnd, ["bath-1", "bath-1", "bath-2", "bath-2", "bath-3", "bath-3", "nurse", "office", "library"]);
      const dest = getDestination(destId);
      const limit = policyFor(s.settings, destId).timeLimitMin;
      const typical = dest.kind === "bathroom" ? 5 : dest.kind === "nurse" ? 14 : dest.kind === "office" ? 7 : 17;
      // about one in six simulated passes runs over its limit
      const planned = rnd() < 0.17 ? limit + 1 + rnd() * 5 : Math.min(limit - 0.5, Math.max(1.5, skewed(rnd, typical, 0.3)));
      out.push({
        type: "REQUEST",
        now,
        studentId: student.id,
        destinationId: destId,
        reason: pick(rnd, REASONS[dest.kind]),
        autoDecideAt: now + (12 + rnd() * 35) * 1000,
        plannedMinutes: planned,
        simOutcome: rnd() < 0.92 ? "approve" : "deny",
      });
      busy.add(student.id);
    }
  }

  // Mr. Okafor's class occasionally sends a new request for the tester to handle.
  const classPending = s.passes.filter(
    (p) => p.status === "pending" && p.teacherId === PERSONA.teacherId && p.studentId !== PERSONA.studentId,
  ).length;
  if (classPending === 0 && rnd() < 0.16) {
    const candidates = STUDENTS.filter(
      (st) => st.teacherId === PERSONA.teacherId && st.id !== PERSONA.studentId && !busy.has(st.id),
    );
    if (candidates.length) {
      const student = pick(rnd, candidates);
      const destId = pick(rnd, ["bath-2", "bath-2", "bath-1", "bath-3", "library", "nurse", "office"]);
      const dest = getDestination(destId);
      out.push({
        type: "REQUEST",
        now,
        studentId: student.id,
        destinationId: destId,
        reason: pick(rnd, REASONS[dest.kind]),
        plannedMinutes: Math.max(2, skewed(rnd, dest.kind === "bathroom" ? 5 : 12, 0.3)),
      });
    }
  }

  // Other teachers confirm their students' returns after a short while.
  for (const p of s.passes) {
    if (p.status === "returned" && p.returnVerified === false && p.teacherId !== PERSONA.teacherId && p.endedAt && now - p.endedAt > 2 * MIN) {
      out.push({ type: "VERIFY", now, passId: p.id, by: "teacher" });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Simulated camera analytics                                          */
/* ------------------------------------------------------------------ */

function FacilityProvider({ children, dispatch }: { children: ReactNode; dispatch: (a: Action) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const settingsRef = useRef(state.settings);
  const offsetRef = useRef(state.clockOffset);

  const [sim, setSim] = useState(() => {
    const start = Date.now() + state.clockOffset;
    const facilities = {} as Record<FacilityId, FacilityState>;
    const runtime = {} as Record<FacilityId, FacilityRuntime>;
    const rng = mulberry32(Math.floor(state.dayStart / 1000));
    for (const meta of FACILITIES) {
      const built = buildFacilityDay(meta, state.settings.facilityCapacity[meta.id], state.dayStart, start, rng);
      facilities[meta.id] = built.state;
      runtime[meta.id] = built.runtime;
    }
    return { facilities, runtime, lastTick: start };
  });

  useEffect(() => {
    settingsRef.current = state.settings;
    offsetRef.current = state.clockOffset;
  }, [state.settings, state.clockOffset]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const settings = settingsRef.current;
      const t = Date.now() + offsetRef.current;
      setSim((prev) => {
        if (!settings.cameraFeedRunning) return { ...prev, lastTick: t };
        const from = Math.max(prev.lastTick, t - 30 * MIN);
        if (t <= from) return prev;
        const facilities = { ...prev.facilities };
        const runtime = { ...prev.runtime };
        for (const meta of FACILITIES) {
          const r = advanceFacility(
            prev.facilities[meta.id],
            prev.runtime[meta.id],
            meta,
            settings.facilityCapacity[meta.id],
            from,
            t,
            Math.random,
            true,
          );
          facilities[meta.id] = r.state;
          runtime[meta.id] = r.runtime;
        }
        return { facilities, runtime, lastTick: t };
      });
    }, 2000);
    return () => window.clearInterval(id);
  }, []);

  const views = useMemo(() => {
    const out = {} as Record<FacilityId, FacilityView>;
    for (const meta of FACILITIES) {
      const f = sim.facilities[meta.id];
      const capacity = state.settings.facilityCapacity[meta.id];
      const windowStart = now - 30 * MIN;
      const entriesLast30 = entriesInWindow(f.history, windowStart - (windowStart % MIN));
      const expectedLast30 = expectedEntries(meta, windowStart, now);
      out[meta.id] = {
        ...f,
        capacity,
        utilization: capacity ? (f.occupancy / capacity) * 100 : 0,
        level: congestionLevel(f.occupancy, capacity, state.settings),
        entriesLast30,
        expectedLast30,
        volumeRatio: expectedLast30 > 0 ? entriesLast30 / expectedLast30 : 1,
      };
    }
    return out;
    // `now` refreshes the 30-minute window every second
  }, [sim.facilities, state.settings, now]);

  // Log congestion changes to the shared activity feed (with a cooldown).
  const lastLevel = useRef<Partial<Record<FacilityId, CongestionLevel>>>({});
  const lastLogged = useRef<Partial<Record<FacilityId, number>>>({});
  useEffect(() => {
    for (const meta of FACILITIES) {
      const v = views[meta.id];
      const prev = lastLevel.current[meta.id];
      lastLevel.current[meta.id] = v.level;
      if (prev === undefined || prev === v.level) continue;
      const since = now - (lastLogged.current[meta.id] ?? 0);
      if (v.level === "congested" && since > 4 * MIN) {
        lastLogged.current[meta.id] = now;
        dispatch({
          type: "LOG",
          event: {
            at: now,
            kind: "facility",
            facilityId: meta.id,
            text: `${getFacility(meta.id).name} reached congested status (${v.occupancy} of ${v.capacity} estimated)`,
          },
        });
      }
    }
  }, [views, now, dispatch]);

  return <FacilityContext.Provider value={views}>{children}</FacilityContext.Provider>;
}

export const ALL_DESTINATIONS = DESTINATIONS;
