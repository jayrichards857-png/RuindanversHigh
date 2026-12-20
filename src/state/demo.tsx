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
import {
  advanceFacility,
  buildFacilityDay,
  correctFacility,
  entriesInWindow,
  estimateConfidence,
  expectedEntries,
  type Confidence,
  type FacilityRuntime,
} from "@/lib/facility";
import { congestionLevel } from "@/lib/passes";
import { resolvePolicy } from "@/lib/policy";
import { mulberry32, pick, skewed } from "@/lib/random";
import { reducer, type Action, type Actor } from "@/lib/reducer";
import { demandFactor, firstBell, lastBell, minuteOfDay, scheduleForDate, setActiveSchedule } from "@/lib/schedule";
import { aiStep } from "@/lib/ai";
import type { OccupancyReading } from "@/lib/auto-approval";
import { CHAT_SCRIPT, QUICK_REPLIES, staffRole } from "@/lib/chat-sim";
import { FACILITIES, HALLWAY_SENSORS, PERSONA, REASONS, SCHOOL, STUDENTS, bathroomsFor, getDestination, getFacility, getTeacher, studentName, syncDirectory } from "@/lib/school";
import { STATE_VERSION, createInitialState } from "@/lib/seed";
import type {
  Announcement,
  AuditEntry,
  CongestionLevel,
  DemoState,
  DestinationPolicy,
  FacilityId,
  FacilityState,
  Role,
  Settings,
  StudentException,
} from "@/lib/types";

/** Storage is scoped by school id so multiple schools' demo data stay isolated. */
const STORAGE_KEY = `realpass-demo:${SCHOOL.id}`;
const MIN = 60_000;

/* ------------------------------------------------------------------ */
/* Persistence (best effort: storage may be unavailable in a sandbox)  */
/* ------------------------------------------------------------------ */

function prepare(state: DemoState): DemoState {
  setActiveSchedule(state.settings.schedule, state.dayStart);
  syncDirectory(state.settings.policies, state.settings.general.schoolName);
  return state;
}

function loadOrCreate(): DemoState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { savedAt: number; state: DemoState };
      const fresh = Date.now() - saved.savedAt < 3 * 60 * MIN;
      const st = saved.state;
      if (st.version === STATE_VERSION && st.schoolId === SCHOOL.id && fresh) {
        const schoolNow = Date.now() + st.clockOffset;
        const end = lastBell(scheduleForDate(st.settings.schedule, schoolNow).periods);
        if (minuteOfDay(schoolNow) < end - 5) return prepare(st);
      }
    }
  } catch {
    /* ignore corrupt or unavailable storage */
  }
  return prepare(createInitialState());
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

export type AuditInput = Omit<AuditEntry, "id" | "at" | "actor" | "actorRole">;

export interface DemoActions {
  setRole: (role: Role) => void;
  /** The person acting in the current role (substitute names apply during coverage). */
  actor: () => Actor;
  requestPass: (destinationId: string, reason: string, note?: string, urgent?: boolean) => void;
  approve: (passId: string, opts?: { override?: boolean; reason?: string }) => void;
  deny: (passId: string, reason: string) => void;
  requestInfo: (passId: string, question: string) => void;
  answerInfo: (passId: string, answer: string) => void;
  cancel: (passId: string) => void;
  returnPass: (passId: string) => void;
  endPass: (passId: string, reason?: string) => void;
  verify: (passId: string) => void;
  extend: (passId: string, minutes: number, reason?: string) => void;
  holdEscalation: (passId: string, reason: string) => void;
  updateSettings: (patch: Partial<Settings>, audit?: AuditInput) => void;
  updatePolicy: (destinationId: string, patch: Partial<DestinationPolicy>, reason?: string) => void;
  alertAction: (alertId: string, op: "acknowledge" | "assign" | "resolve" | "reopen" | "note", opts?: { assignee?: string; note?: string }) => void;
  publishAnnouncement: (a: Omit<Announcement, "id" | "createdAt" | "createdBy">) => void;
  withdrawAnnouncement: (id: string) => void;
  addException: (e: Omit<StudentException, "id" | "createdAt" | "history" | "authorizedBy">) => void;
  revokeException: (id: string, note: string) => void;
  reviewException: (id: string, note: string, reviewAt?: number) => void;
  setCoverage: (teacherId: string, substitute: string, reason: string) => void;
  endCoverage: (teacherId: string) => void;
  markRead: (ids: string[]) => void;
  /** Post to Teacher Chat as the current staff persona. */
  sendChat: (text: string) => void;
  readChat: () => void;
  /** Post a "can someone check?" message to Teacher Chat and acknowledge the alert. */
  askStaffToCheck: (alertId: string) => void;
  setPaused: (paused: boolean) => void;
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
  confidence: Confidence;
}

export interface FacilityControls {
  /** Apply a staff-observed count (simulation). */
  correct: (id: FacilityId, observed: number, reason: string) => void;
  /** Simulated hallway walkthrough: what a staff member would count right now. */
  walkthrough: (id: FacilityId) => number;
}

const FacilityContext = createContext<Record<FacilityId, FacilityView> | null>(null);
const FacilityControlsContext = createContext<FacilityControls | null>(null);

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

export function useFacilityControls() {
  const ctx = useContext(FacilityControlsContext);
  if (!ctx) throw new Error("useFacilityControls must be used inside <DemoProvider>");
  return ctx;
}

export function actorFor(state: DemoState, role: Role): Actor {
  if (role === "admin") return { name: PERSONA.admin.name, role: "Administrator" };
  if (role === "teacher") {
    const c = state.coverage.find((x) => x.teacherId === PERSONA.teacherId);
    return c ? { name: `${c.substitute} (substitute)`, role: "Substitute" } : { name: "Mr. Okafor", role: "Teacher" };
  }
  return { name: studentName(PERSONA.studentId), role: "Student" };
}

/** Who is speaking in Teacher Chat for the current role (students have no access). */
export function chatIdentity(state: DemoState): { name: string; role: string; key: "teacher" | "admin" } | null {
  if (state.role === "admin") return { name: "Dr. Marsh", role: "Assistant Principal", key: "admin" };
  if (state.role === "teacher") {
    const c = state.coverage.find((x) => x.teacherId === PERSONA.teacherId);
    return c ? { name: c.substitute, role: "Substitute · Room 214", key: "teacher" } : { name: "Mr. Okafor", role: "Biology", key: "teacher" };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Provider                                                            */
/* ------------------------------------------------------------------ */

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadOrCreate);
  const stateRef = useRef(state);
  /** Latest anonymous occupancy readings, kept by the facility simulation for automatic approvals. */
  const readingsRef = useRef<Partial<Record<FacilityId, OccupancyReading>>>({});
  const [now, setNow] = useState(() => Date.now() + state.clockOffset);

  // Keep the shared directory and bell schedule in step with settings (idempotent).
  prepare(state);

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
      if (!s.settings.backgroundActivity || s.settings.simulationPaused) return;
      const t = Date.now() + s.clockOffset;
      for (const a of backgroundStep(s, t, readingsRef.current)) dispatch(a);
    }, 5000);
    return () => window.clearInterval(id);
  }, []);

  // Simulated RealPass AI: anonymous hallway activity and unusual pass demand.
  useEffect(() => {
    const run = () => {
      const s = stateRef.current;
      if (s.settings.simulationPaused || !s.settings.aiAlerts) return;
      for (const a of aiStep(s, Date.now() + s.clockOffset, Math.random)) dispatch(a);
    };
    const first = window.setTimeout(run, 4000);
    const id = window.setInterval(run, 10_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  // Teacher Chat: scripted staff messages at a believable pace, plus replies.
  const chatQueue = useRef<{ at: number; author: string; text: string }[]>([]);
  const chatCursor = useRef(-1);
  const nextChatAt = useRef(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = stateRef.current;
      if (s.settings.simulationPaused) return;
      const real = Date.now();
      const t = real + s.clockOffset;
      const due = chatQueue.current.filter((m) => m.at <= real);
      chatQueue.current = chatQueue.current.filter((m) => m.at > real);
      for (const m of due) dispatch({ type: "CHAT_SEND", now: t, author: m.author, authorRole: staffRole(m.author), text: m.text, simulated: true });
      if (chatCursor.current < 0) {
        // First run: start somewhere random in the script, first message in ~45s.
        chatCursor.current = Math.floor(Math.random() * CHAT_SCRIPT.length);
        nextChatAt.current = real + 45_000;
      }
      if (real >= nextChatAt.current && minuteOfDay(t) < lastBell()) {
        const msg = CHAT_SCRIPT[chatCursor.current % CHAT_SCRIPT.length];
        chatCursor.current += 1;
        dispatch({ type: "CHAT_SEND", now: t, author: msg.author, authorRole: staffRole(msg.author), text: msg.text, simulated: true });
        if (msg.reply) chatQueue.current.push({ at: real + 12_000 + Math.random() * 15_000, ...msg.reply });
        nextChatAt.current = real + 100_000 + Math.random() * 110_000;
      }
    }, 3000);
    return () => window.clearInterval(id);
  }, []);

  const actions = useMemo<DemoActions>(() => {
    const actor = () => actorFor(stateRef.current, stateRef.current.role);
    const by = () => (stateRef.current.role === "admin" ? "admin" : "teacher") as "admin" | "teacher";
    return {
      schoolNow,
      actor,
      setRole: (role) => dispatch({ type: "SET_ROLE", role }),
      requestPass: (destinationId, reason, note, urgent) => {
        const t = schoolNow();
        const secs = stateRef.current.settings.autoDecideSeconds;
        dispatch({
          type: "REQUEST",
          now: t,
          studentId: PERSONA.studentId,
          destinationId,
          reason,
          note,
          urgent,
          autoDecideAt: secs > 0 ? t + secs * 1000 : undefined,
          occupancy: readingsRef.current[destinationId as FacilityId],
        });
      },
      approve: (passId, opts) =>
        dispatch({ type: "DECIDE", now: schoolNow(), passId, approve: true, by: by(), actor: actor(), override: opts?.override, reason: opts?.reason }),
      deny: (passId, reason) => dispatch({ type: "DECIDE", now: schoolNow(), passId, approve: false, by: by(), actor: actor(), reason }),
      requestInfo: (passId, question) => dispatch({ type: "REQUEST_INFO", now: schoolNow(), passId, question, actor: actor() }),
      answerInfo: (passId, answer) => {
        const t = schoolNow();
        const secs = stateRef.current.settings.autoDecideSeconds;
        dispatch({ type: "ANSWER_INFO", now: t, passId, answer, autoDecideAt: secs > 0 ? t + secs * 1000 : undefined });
      },
      cancel: (passId) => dispatch({ type: "CANCEL", now: schoolNow(), passId }),
      returnPass: (passId) => dispatch({ type: "RETURN", now: schoolNow(), passId, by: "student" }),
      endPass: (passId, reason) => dispatch({ type: "RETURN", now: schoolNow(), passId, by: by(), actor: actor(), reason }),
      verify: (passId) => dispatch({ type: "VERIFY", now: schoolNow(), passId, actor: actor() }),
      extend: (passId, minutes, reason) => dispatch({ type: "EXTEND", now: schoolNow(), passId, minutes, actor: actor(), reason }),
      holdEscalation: (passId, reason) => dispatch({ type: "HOLD_ESCALATION", now: schoolNow(), passId, actor: actor(), reason }),
      updateSettings: (patch, audit) => dispatch({ type: "UPDATE_SETTINGS", patch, actor: audit ? actor() : undefined, audit, now: schoolNow() }),
      updatePolicy: (destinationId, patch, reason) => dispatch({ type: "UPDATE_POLICY", now: schoolNow(), destinationId, patch, actor: actor(), reason }),
      alertAction: (alertId, op, opts) => dispatch({ type: "ALERT_ACTION", now: schoolNow(), alertId, op, actor: actor(), assignee: opts?.assignee, note: opts?.note }),
      publishAnnouncement: (announcement) => dispatch({ type: "PUBLISH_ANNOUNCEMENT", now: schoolNow(), announcement, actor: actor() }),
      withdrawAnnouncement: (id) => dispatch({ type: "WITHDRAW_ANNOUNCEMENT", now: schoolNow(), id, actor: actor() }),
      addException: (exception) => dispatch({ type: "ADD_EXCEPTION", now: schoolNow(), exception, actor: actor() }),
      revokeException: (id, note) => dispatch({ type: "REVOKE_EXCEPTION", now: schoolNow(), id, actor: actor(), note }),
      reviewException: (id, note, reviewAt) => dispatch({ type: "REVIEW_EXCEPTION", now: schoolNow(), id, actor: actor(), note, reviewAt }),
      setCoverage: (teacherId, substitute, reason) => dispatch({ type: "SET_COVERAGE", now: schoolNow(), teacherId, substitute, reason, actor: actor() }),
      endCoverage: (teacherId) => dispatch({ type: "END_COVERAGE", now: schoolNow(), teacherId, actor: actor() }),
      markRead: (ids) => dispatch({ type: "MARK_READ", role: stateRef.current.role, ids }),
      sendChat: (text) => {
        const me = chatIdentity(stateRef.current);
        if (!me || !text.trim()) return;
        dispatch({ type: "CHAT_SEND", now: schoolNow(), author: me.name, authorRole: me.role, text });
        dispatch({ type: "CHAT_READ", role: me.key, at: schoolNow() });
        // Someone usually answers within half a minute.
        if (Math.random() < 0.7) {
          const others = ["Ms. Davis", "Mr. Brooks", "Ms. Raman", "Mrs. Molina", "Mr. Tran", "Dr. Marsh", "Mr. Okafor"].filter((n) => n !== me.name);
          chatQueue.current.push({ at: Date.now() + 8000 + Math.random() * 14_000, author: pick(Math.random, others), text: pick(Math.random, QUICK_REPLIES) });
        }
      },
      readChat: () => {
        const me = chatIdentity(stateRef.current);
        if (me) dispatch({ type: "CHAT_READ", role: me.key, at: schoolNow() });
      },
      askStaffToCheck: (alertId) => {
        const s = stateRef.current;
        const me = chatIdentity(s);
        const a = s.alerts.find((x) => x.id === alertId);
        if (!me || !a) return;
        const zone = HALLWAY_SENSORS.find((z) => z.id === a.sensorId);
        const place = zone ? `the ${zone.area}` : a.facilityId ? `the hallway outside the ${getFacility(a.facilityId).name.toLowerCase()}` : a.destinationId ? `the ${getDestination(a.destinationId).name.toLowerCase()}` : "the hallway";
        const floor = zone?.floor ?? (a.facilityId ? getFacility(a.facilityId).floor : 2);
        const text = zone
          ? `Can someone near ${place} take a quick walk by? RealPass flagged unusual hallway activity there (anonymous counts, no students identified).`
          : `Can someone check ${place}? RealPass shows it's busier than usual.`;
        dispatch({ type: "CHAT_SEND", now: schoolNow(), author: me.name, authorRole: me.role, text });
        dispatch({ type: "ALERT_ACTION", now: schoolNow(), alertId, op: "acknowledge", actor: actor(), note: "Asked staff to check in Teacher Chat" });
        const nearby = { 1: ["Ms. Raman", "Ms. Davis", "Ms. Bello"], 2: ["Mrs. Molina", "Mr. Okafor"], 3: ["Mr. Brooks", "Mr. Tran", "Mr. Kowalski"] }[floor].filter((n) => n !== me.name);
        chatQueue.current.push({ at: Date.now() + 9000 + Math.random() * 9000, author: pick(Math.random, nearby), text: "On my way. I'll report back." });
      },
      setPaused: (paused) =>
        dispatch({
          type: "UPDATE_SETTINGS",
          patch: { simulationPaused: paused },
          actor: actor(),
          audit: { action: "settings.changed", target: "Demo simulation", prev: paused ? "Running" : "Paused", next: paused ? "Paused" : "Running" },
          now: schoolNow(),
        }),
      visit: (key) => dispatch({ type: "VISIT", key }),
      reset: () => {
        const fresh = prepare(createInitialState());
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
        <FacilityProvider key={state.sessionId} dispatch={dispatch} readingsRef={readingsRef}>
          {children}
        </FacilityProvider>
      </ClockContext.Provider>
    </DemoContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Background school activity                                          */
/* ------------------------------------------------------------------ */

function backgroundStep(s: DemoState, now: number, readings: Partial<Record<FacilityId, OccupancyReading>>): Action[] {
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
  if (minute >= lastBell()) return out;
  const allowed = (studentId: string, destId: string) => resolvePolicy(s, studentId, destId, now).requestBlocks.length === 0;

  // Keep school-wide movement at a realistic level for the time of day.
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
          occupancy: readings[destId as FacilityId],
        });
        busy.add(student.id);
      }
    }
  }

  // Mr. Okafor's class occasionally sends a new request for the tester to handle.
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
          occupancy: readings[destId as FacilityId],
        });
      }
    }
  }

  // Other teachers confirm their students' returns after a short while.
  for (const p of s.passes) {
    if (p.status === "returned" && p.returnVerified === false && p.teacherId !== PERSONA.teacherId && p.endedAt && now - p.endedAt > 2 * MIN) {
      const t = p.teacherId;
      out.push({ type: "VERIFY", now, passId: p.id, actor: { name: s.coverage.find((c) => c.teacherId === t)?.substitute ?? getTeacher(t).displayName, role: "Teacher" } });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Simulated camera analytics                                          */
/* ------------------------------------------------------------------ */

interface SimState {
  facilities: Record<FacilityId, FacilityState>;
  runtime: Record<FacilityId, FacilityRuntime>;
  lastTick: number;
  correctionSeq: number;
}

function FacilityProvider({
  children,
  dispatch,
  readingsRef,
}: {
  children: ReactNode;
  dispatch: (a: Action) => void;
  readingsRef: { current: Partial<Record<FacilityId, OccupancyReading>> };
}) {
  const { state, actions } = useDemo();
  const now = useNow();
  const settingsRef = useRef(state.settings);
  const offsetRef = useRef(state.clockOffset);

  const [sim, setSim] = useState<SimState>(() => {
    const start = Date.now() + state.clockOffset;
    const facilities = {} as Record<FacilityId, FacilityState>;
    const runtime = {} as Record<FacilityId, FacilityRuntime>;
    const rng = mulberry32(Math.floor(state.dayStart / 1000));
    for (const meta of FACILITIES) {
      const built = buildFacilityDay(meta, state.settings.facilityCapacity[meta.id], state.dayStart, start, rng);
      // Counters are zeroed at the start of each day.
      facilities[meta.id] = { ...built.state, lastCorrectionAt: state.dayStart };
      runtime[meta.id] = built.runtime;
    }
    return { facilities, runtime, lastTick: start, correctionSeq: 1 };
  });
  const simRef = useRef(sim);
  useEffect(() => {
    simRef.current = sim;
  }, [sim]);

  useEffect(() => {
    settingsRef.current = state.settings;
    offsetRef.current = state.clockOffset;
  }, [state.settings, state.clockOffset]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const settings = settingsRef.current;
      const t = Date.now() + offsetRef.current;
      setSim((prev) => {
        if (settings.simulationPaused) return { ...prev, lastTick: t };
        if (!settings.cameraFeedRunning) {
          const facilities = { ...prev.facilities };
          for (const meta of FACILITIES) if (!facilities[meta.id].pausedSince) facilities[meta.id] = { ...facilities[meta.id], pausedSince: t };
          return { ...prev, facilities, lastTick: t };
        }
        const from = Math.max(prev.lastTick, t - 30 * MIN);
        if (t <= from) return prev;
        const facilities = { ...prev.facilities };
        const runtime = { ...prev.runtime };
        for (const meta of FACILITIES) {
          const base = prev.facilities[meta.id].pausedSince ? { ...prev.facilities[meta.id], pausedSince: undefined } : prev.facilities[meta.id];
          const r = advanceFacility(base, prev.runtime[meta.id], meta, settings.facilityCapacity[meta.id], from, t, Math.random, true);
          facilities[meta.id] = r.state;
          runtime[meta.id] = r.runtime;
        }
        return { ...prev, facilities, runtime, lastTick: t };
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
        confidence: estimateConfidence(f, now, state.settings.cameraFeedRunning && !state.settings.simulationPaused),
      };
    }
    return out;
    // `now` refreshes the 30-minute window every second
  }, [sim.facilities, state.settings, now]);

  useEffect(() => {
    const r: Partial<Record<FacilityId, OccupancyReading>> = {};
    for (const meta of FACILITIES) r[meta.id] = { inside: views[meta.id].occupancy, capacity: views[meta.id].capacity, accuracy: views[meta.id].confidence.level };
    readingsRef.current = r;
  }, [views, readingsRef]);

  const controls = useMemo<FacilityControls>(
    () => ({
      walkthrough: (id) => Math.max(0, simRef.current.runtime[id].trueOccupancy),
      correct: (id, observed, reason) => {
        const t = actions.schoolNow();
        const before = simRef.current.facilities[id].occupancy;
        setSim((prev) => ({
          ...prev,
          correctionSeq: prev.correctionSeq + 1,
          facilities: { ...prev.facilities, [id]: correctFacility(prev.facilities[id], observed, t, prev.correctionSeq) },
        }));
        dispatch({
          type: "AUDIT",
          now: t,
          actor: actions.actor(),
          entry: { action: "occupancy.corrected", target: getFacility(id).name, destinationId: id, prev: `${before} estimated`, next: `${observed} observed`, reason },
        });
        dispatch({ type: "LOG", event: { at: t, kind: "facility", facilityId: id, text: `${getFacility(id).name} estimate corrected to ${observed} by ${actions.actor().name}` } });
      },
    }),
    [actions, dispatch],
  );

  // Bathroom passes started in the last 30 minutes vs. today's usual 30-minute rate.
  const passStarts = useMemo(() => {
    const out: Partial<Record<FacilityId, { last30: number; usual30: number }>> = {};
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    const dayStart = midnight + firstBell() * MIN;
    const spans = Math.max(1, (now - dayStart) / (30 * MIN));
    for (const meta of FACILITIES) {
      let last30 = 0;
      let today = 0;
      for (const p of state.passes) {
        if (p.destinationId !== meta.id || !p.startedAt || p.startedAt < dayStart || p.startedAt > now) continue;
        today++;
        if (p.startedAt >= now - 30 * MIN) last30++;
      }
      out[meta.id] = { last30, usual30: today / spans };
    }
    return out;
  }, [state.passes, now]);

  // Monitoring alerts: congestion, unreliable estimates and a paused feed (transition-based).
  const lastSignal = useRef<Record<string, string>>({});
  const lastLogged = useRef<Partial<Record<FacilityId, number>>>({});
  useEffect(() => {
    const signal = (key: string, value: string, onChange: () => void) => {
      if (lastSignal.current[key] === value) return;
      lastSignal.current[key] = value;
      onChange();
    };
    const running = state.settings.cameraFeedRunning;
    signal("feed", running ? "on" : "off", () =>
      running
        ? dispatch({ type: "RESOLVE_ALERT", now, key: "feed-paused", note: "Simulated feed resumed" })
        : dispatch({
            type: "UPSERT_ALERT",
            now,
            spec: { key: "feed-paused", type: "feed-paused", severity: "warning", scope: "admin", source: "system", title: "Simulated camera feed paused", detail: "Occupancy estimates are frozen until the simulated feed resumes.", why: "Someone paused the simulated camera feed in Bathrooms or Settings." },
          }),
    );
    for (const meta of FACILITIES) {
      const v = views[meta.id];
      const trusted = running && (v.confidence.level === "high" || v.confidence.level === "medium");
      const trafficUp = v.volumeRatio >= 1.5 && v.entriesLast30 >= 8;
      const passesLast30 = passStarts[meta.id]?.last30 ?? 0;
      const passesUsual = passStarts[meta.id]?.usual30 ?? 0;
      const explained = passesLast30 >= Math.max(2, passesUsual * 1.2) && passesLast30 >= v.entriesLast30 * 0.6;
      // Busy bathroom: congested now, or extra traffic that bathroom passes explain.
      // Extra traffic that passes don't explain gets its own reviewable alert below.
      const hot = v.level === "congested" || (trafficUp && explained);
      const calm = v.level === "normal" && v.volumeRatio < 1.3;
      signal(`activity:${meta.id}`, hot ? "hot" : calm ? "calm" : "mid", () => {
        if (hot) {
          dispatch({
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
              why: `Simulated entrance counts show about ${v.occupancy} of ${v.capacity} people inside and ${v.entriesLast30} entries in the last 30 minutes (usually about ${Math.max(1, Math.round(v.expectedLast30))}). This comes from anonymous counts at the entrance, not from student passes.`,
            },
          });
          const since = now - (lastLogged.current[meta.id] ?? 0);
          if (since > 4 * MIN) {
            lastLogged.current[meta.id] = now;
            dispatch({ type: "LOG", event: { at: now, kind: "facility", facilityId: meta.id, text: `${meta.name} busier than normal (${v.occupancy} of ${v.capacity} estimated)` } });
          }
        } else if (calm) {
          dispatch({ type: "RESOLVE_ALERT", now, key: `congestion:${meta.id}`, note: "Activity back to normal" });
        }
      });
      // Traffic without matching passes: entrance counts are well above normal but
      // bathroom passes to this bathroom are not. Only from trusted counts, never
      // linked to a student, and always a reviewable alert rather than an accusation.
      const mismatch = trusted && trafficUp && !explained;
      const settled = !running || v.volumeRatio < 1.25 || explained;
      signal(`mismatch:${meta.id}`, mismatch ? "yes" : settled ? "no" : "mid", () =>
        mismatch
          ? dispatch({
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
                title: "Traffic without matching passes",
                detail: `${meta.name}: ${v.entriesLast30} entrance crossings in 30 minutes, but only ${passesLast30} bathroom ${passesLast30 === 1 ? "pass" : "passes"} started there.`,
                why: `Anonymous entrance counts are about ${Math.round(v.volumeRatio * 10) / 10}× the usual for this time of day, while bathroom passes to this bathroom are not up the same way. Gaps like this have ordinary causes too: staff, visitors, or students from another bathroom. Nobody is identified and this is not evidence that any student is skipping. A staff member can look in on the hallway and ask students to show their pass code.`,
              },
            })
          : settled && dispatch({ type: "RESOLVE_ALERT", now, key: `discrepancy:${meta.id}`, note: "Entrance traffic and passes line up again" }),
      );
      if (running) {
        const unreliable = v.confidence.level === "low" || v.confidence.level === "insufficient";
        signal(`conf:${meta.id}`, unreliable ? "bad" : "ok", () =>
          unreliable
            ? dispatch({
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
              })
            : dispatch({ type: "RESOLVE_ALERT", now, key: `occupancy:${meta.id}`, note: "Estimate reconciles again" }),
        );
      }
    }
  }, [views, now, dispatch, state.settings.cameraFeedRunning, passStarts]);

  return (
    <FacilityControlsContext.Provider value={controls}>
      <FacilityContext.Provider value={views}>{children}</FacilityContext.Provider>
    </FacilityControlsContext.Provider>
  );
}

export type { Actor };
