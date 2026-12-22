"use client";

/**
 * The app's data layer. Every screen uses the same hooks (useDemo, useNow,
 * useFacilities, useFacilityControls, useSession) whichever backend is active:
 *
 *  - "server": the RealPass server holds the school. The browser shows the
 *    server's snapshot, applies each change locally for instant feedback, sends
 *    it as a command, and replaces its copy with the server's answer. It polls
 *    every few seconds so changes from other people and devices appear.
 *  - "local": the offline preview (static export, no server). One demo school
 *    runs in this browser and is saved to localStorage only.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { onScreen, type AreaView } from "@/lib/areas";
import { withoutBathroomVisits } from "@/lib/bathroom-privacy";
import type { Command } from "@/lib/commands";
import { actorFor, chatIdentity } from "@/lib/actors";
import { demoDirectory, demoSchoolSettings, type DemoCode } from "@/lib/demo-schools";
import {
  areasNow,
  checkArea,
  checkRequest,
  correctOccupancy,
  createSim,
  facilityViews,
  queueChatReply,
  queueCheckReply,
  readingsFrom,
  step,
  walkthrough as simWalkthrough,
  type FacilityView,
  type SimState,
  type World,
} from "@/lib/engine";
import { reducer, type Action, type Actor } from "@/lib/reducer";
import type { ReportKind } from "@/lib/reports";
import { lastBell, minuteOfDay, scheduleForDate, setActiveSchedule } from "@/lib/schedule";
import { AREAS, PERSONA, applyDirectory, getDestination, syncDirectory, type SchoolDirectory } from "@/lib/school";
import { STATE_VERSION, createInitialState } from "@/lib/seed";
import type { Announcement, DemoState, DestinationPolicy, FacilityId, Role, Settings, StudentException, ZoneState } from "@/lib/types";
import type { Snapshot } from "@/server/snapshot";

export { actorFor, chatIdentity };
export type { Actor, FacilityView };

const MIN = 60_000;

/* ------------------------------------------------------------------ */
/* Contexts                                                            */
/* ------------------------------------------------------------------ */


export interface DemoActions {
  setRole: (role: Role) => void;
  /** The person acting in the current role (substitute names apply during coverage). */
  actor: () => Actor;
  requestPass: (destinationId: string, reason: string, note?: string, urgent?: boolean, teacherId?: string) => void;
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
  /** Saves the change. The change history entry is worked out from what actually changed. */
  updateSettings: (patch: Partial<Settings>, reason?: string) => void;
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
  /** Post to Teacher Chat as the current staff member. */
  sendChat: (text: string) => void;
  readChat: () => void;
  /** Post a "can someone check?" message to Teacher Chat and acknowledge the alert. */
  askStaffToCheck: (alertId: string) => void;
  /** Hall monitors: tell the administrators about something they saw. */
  report: (r: { kind: ReportKind; placeId: string; note?: string; passId?: string }) => void;
  /** Emergency Secure Mode. On a server nothing changes on the screen until the server has it. */
  startSecureMode: (drill: boolean, note?: string) => void;
  endSecureMode: (note?: string) => void;
  /** "I went there and looked. Nobody is there." */
  checkArea: (areaId: string) => void;
  someoneThere: (areaId: string) => void;
  setPaused: (paused: boolean) => void;
  reset: () => void;
  visit: (key: string) => void;
  schoolNow: () => number;
}

export interface FacilityControls {
  /** Apply a staff-observed count. */
  correct: (id: FacilityId, observed: number, reason: string) => void;
  /** Demo only: what a staff walkthrough would count right now (simulation ground truth). */
  walkthrough: (id: FacilityId) => number;
}

export interface SessionInfo {
  mode: "server" | "local";
  schoolCode: string;
  schoolName: string;
  /** Demo schools hold fictional data and offer the simulation controls. */
  demo: boolean;
  userName: string;
  role: Role;
  canSwitchRole: boolean;
  /** False for someone who only signs in with a connected school account. */
  hasPassword: boolean;
  /** The server can turn on two-step sign-in. */
  twoStepAvailable: boolean;
  /** "simulated" for demo schools, "hardware" for real schools (counts only from approved devices). */
  simMode: SimState["mode"];
  /** Leave this school and return to the school selection screen. */
  exit: () => void;
}

interface DemoContextValue {
  state: DemoState;
  actions: DemoActions;
}

const DemoContext = createContext<DemoContextValue | null>(null);
const ClockContext = createContext<number>(0);
const FacilityContext = createContext<Record<FacilityId, FacilityView> | null>(null);
const FacilityControlsContext = createContext<FacilityControls | null>(null);
const SessionContext = createContext<SessionInfo | null>(null);
const ZonesContext = createContext<Record<string, ZoneState> | null>(null);
const AreasContext = createContext<AreaView[]>([]);

export function useDemo() {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error("useDemo must be used inside <DemoProvider>");
  return ctx;
}

/** School-clock time, updated every second. */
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

/**
 * Simulated hallway camera watch areas (anonymous figures only). Administrators
 * of demo schools only; null for everyone else and for real schools.
 */
export function useWatchAreas() {
  return useContext(ZonesContext);
}

/** What is known about every area and bathroom right now (lib/areas.ts). Empty for students. */
export function useAreas() {
  return useContext(AreasContext);
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <DemoProvider>");
  return ctx;
}

/** Keeps the bell schedule and edited names in step with settings (idempotent). */
function prepare(state: DemoState): DemoState {
  setActiveSchedule(state.settings.schedule, state.dayStart);
  syncDirectory(state.settings.policies, state.settings.general.schoolName);
  return state;
}

/* ------------------------------------------------------------------ */
/* Actions: one definition for both backends                           */
/* ------------------------------------------------------------------ */

type Side = { kind: "chat-reply"; me: string } | { kind: "check-reply"; me: string; floor: number } | { kind: "check-area"; areaId: string };

interface ActionDeps {
  state: () => DemoState;
  now: () => number;
  readings: () => ReturnType<typeof readingsFrom>;
  /** Apply `local` right away and (server) send `cmd`. */
  exec: (local: Action[], cmd: Command | null, side?: Side) => void;
  setRole: (role: Role) => void;
  reset: () => void;
}

/** Filled in by the provider after each render. */
interface DepsHolder {
  current: ActionDeps | null;
}

function createActions(): { holder: DepsHolder; actions: DemoActions } {
  const holder: DepsHolder = { current: null };
  return { holder, actions: buildActions(holder) };
}

/**
 * Actions read their dependencies through a holder that the provider refreshes
 * after every render, so the action object itself never changes.
 */
function buildActions(ref: DepsHolder): DemoActions {
  const deps = () => {
    if (!ref.current) throw new Error("RealPass actions used before the provider mounted");
    return ref.current;
  };
  const d: ActionDeps = {
    state: () => deps().state(),
    now: () => deps().now(),
    readings: () => deps().readings(),
    exec: (local, cmd, side) => deps().exec(local, cmd, side),
    setRole: (role) => deps().setRole(role),
    reset: () => deps().reset(),
  };
  const actor = () => actorFor(d.state(), d.state().role);
  const by = () => (d.state().role === "admin" ? "admin" : "teacher") as "admin" | "teacher";
  const autoAt = (t: number) => {
    const secs = d.state().settings.autoDecideSeconds;
    return secs > 0 ? t + secs * 1000 : undefined;
  };
  return {
    schoolNow: d.now,
    actor,
    setRole: d.setRole,
    reset: d.reset,
    requestPass: (destinationId, reason, note, urgent, teacherId) => {
      const t = d.now();
      d.exec(
        [
          {
            type: "REQUEST",
            now: t,
            studentId: PERSONA.studentId,
            teacherId,
            destinationId,
            reason,
            note,
            urgent,
            autoDecideAt: autoAt(t),
            occupancy: d.readings()[destinationId as FacilityId],
          },
        ],
        { type: "request-pass", destinationId, teacherId, reason, note, urgent },
      );
    },
    approve: (passId, opts) =>
      d.exec(
        [
          {
            type: "DECIDE",
            now: d.now(),
            passId,
            approve: true,
            by: by(),
            actor: actor(),
            override: opts?.override,
            reason: opts?.reason,
          },
        ],
        {
          type: "approve",
          passId,
          override: opts?.override,
          reason: opts?.reason,
        },
      ),
    deny: (passId, reason) =>
      d.exec(
        [
          {
            type: "DECIDE",
            now: d.now(),
            passId,
            approve: false,
            by: by(),
            actor: actor(),
            reason,
          },
        ],
        { type: "deny", passId, reason },
      ),
    requestInfo: (passId, question) =>
      d.exec(
        [
          {
            type: "REQUEST_INFO",
            now: d.now(),
            passId,
            question,
            actor: actor(),
          },
        ],
        { type: "request-info", passId, question },
      ),
    answerInfo: (passId, answer) => {
      const t = d.now();
      d.exec(
        [
          {
            type: "ANSWER_INFO",
            now: t,
            passId,
            answer,
            autoDecideAt: autoAt(t),
          },
        ],
        { type: "answer-info", passId, answer },
      );
    },
    cancel: (passId) =>
      d.exec([{ type: "CANCEL", now: d.now(), passId }], {
        type: "cancel",
        passId,
      }),
    returnPass: (passId) =>
      d.exec([{ type: "RETURN", now: d.now(), passId, by: "student" }], {
        type: "return",
        passId,
      }),
    endPass: (passId, reason) =>
      d.exec(
        [
          {
            type: "RETURN",
            now: d.now(),
            passId,
            by: by(),
            actor: actor(),
            reason,
          },
        ],
        { type: "end-pass", passId, reason },
      ),
    verify: (passId) =>
      d.exec([{ type: "VERIFY", now: d.now(), passId, actor: actor() }], {
        type: "verify",
        passId,
      }),
    extend: (passId, minutes, reason) =>
      d.exec(
        [
          {
            type: "EXTEND",
            now: d.now(),
            passId,
            minutes,
            actor: actor(),
            reason,
          },
        ],
        { type: "extend", passId, minutes, reason },
      ),
    holdEscalation: (passId, reason) =>
      d.exec(
        [
          {
            type: "HOLD_ESCALATION",
            now: d.now(),
            passId,
            actor: actor(),
            reason,
          },
        ],
        { type: "hold", passId, reason },
      ),
    updateSettings: (patch, reason) =>
      d.exec(
        [
          {
            type: "UPDATE_SETTINGS",
            now: d.now(),
            patch,
            actor: actor(),
            reason,
          },
        ],
        { type: "update-settings", patch, reason },
      ),
    updatePolicy: (destinationId, patch, reason) =>
      d.exec(
        [
          {
            type: "UPDATE_POLICY",
            now: d.now(),
            destinationId,
            patch,
            actor: actor(),
            reason,
          },
        ],
        { type: "update-policy", destinationId, patch, reason },
      ),
    alertAction: (alertId, op, opts) =>
      d.exec(
        [
          {
            type: "ALERT_ACTION",
            now: d.now(),
            alertId,
            op,
            actor: actor(),
            assignee: opts?.assignee,
            note: opts?.note,
          },
        ],
        {
          type: "alert",
          alertId,
          op,
          assignee: opts?.assignee,
          note: opts?.note,
        },
      ),
    publishAnnouncement: (announcement) =>
      d.exec(
        [
          {
            type: "PUBLISH_ANNOUNCEMENT",
            now: d.now(),
            announcement,
            actor: actor(),
          },
        ],
        { type: "publish-announcement", announcement },
      ),
    withdrawAnnouncement: (id) => d.exec([{ type: "WITHDRAW_ANNOUNCEMENT", now: d.now(), id, actor: actor() }], { type: "withdraw-announcement", id }),
    addException: (exception) => d.exec([{ type: "ADD_EXCEPTION", now: d.now(), exception, actor: actor() }], { type: "add-exception", exception }),
    revokeException: (id, note) => d.exec([{ type: "REVOKE_EXCEPTION", now: d.now(), id, actor: actor(), note }], { type: "revoke-exception", id, note }),
    reviewException: (id, note, reviewAt) =>
      d.exec(
        [
          {
            type: "REVIEW_EXCEPTION",
            now: d.now(),
            id,
            actor: actor(),
            note,
            reviewAt,
          },
        ],
        { type: "review-exception", id, note, reviewAt },
      ),
    setCoverage: (teacherId, substitute, reason) =>
      d.exec(
        [
          {
            type: "SET_COVERAGE",
            now: d.now(),
            teacherId,
            substitute,
            reason,
            actor: actor(),
          },
        ],
        { type: "set-coverage", teacherId, substitute, reason },
      ),
    endCoverage: (teacherId) => d.exec([{ type: "END_COVERAGE", now: d.now(), teacherId, actor: actor() }], { type: "end-coverage", teacherId }),
    markRead: (ids) =>
      d.exec([{ type: "MARK_READ", role: d.state().role, ids }], {
        type: "mark-read",
        ids,
      }),
    sendChat: (text) => {
      const me = chatIdentity(d.state());
      if (!me || !text.trim()) return;
      const t = d.now();
      d.exec(
        [
          {
            type: "CHAT_SEND",
            now: t,
            author: me.name,
            authorRole: me.role,
            text,
          },
          { type: "CHAT_READ", role: me.key, at: t },
        ],
        { type: "chat-send", text },
        { kind: "chat-reply", me: me.name },
      );
    },
    readChat: () => {
      const me = chatIdentity(d.state());
      if (me)
        d.exec([{ type: "CHAT_READ", role: me.key, at: d.now() }], {
          type: "chat-read",
        });
    },
    report: (r) => d.exec([{ type: "REPORT", now: d.now(), actor: actor(), ...r }], { type: "report", ...r }),
    askStaffToCheck: (alertId) => {
      const s = d.state();
      const me = chatIdentity(s);
      const req = checkRequest(s, alertId);
      if (!me || !req) return;
      const t = d.now();
      d.exec(
        [
          {
            type: "CHAT_SEND",
            now: t,
            author: me.name,
            authorRole: me.role,
            text: req.text,
          },
          {
            type: "ALERT_ACTION",
            now: t,
            alertId,
            op: "acknowledge",
            actor: actor(),
            note: "Asked staff to check in Teacher Chat",
          },
        ],
        { type: "ask-staff-to-check", alertId },
        { kind: "check-reply", me: me.name, floor: req.floor },
      );
    },
    startSecureMode: (drill, note) => d.exec([{ type: "SECURE_START", now: d.now(), actor: actor(), drill, note }], { type: "start-secure-mode", drill, note }),
    endSecureMode: (note) => d.exec([{ type: "SECURE_END", now: d.now(), actor: actor(), note }], { type: "end-secure-mode", note }),
    checkArea: (areaId) => d.exec([], { type: "check-area", areaId, wentAndLooked: true }, { kind: "check-area", areaId }),
    someoneThere: (areaId) => d.exec([{ type: "SOMEONE_THERE", now: d.now(), actor: actor(), areaId, name: AREAS.find((a) => a.id === areaId)?.name ?? getDestination(areaId).name }], { type: "someone-there", areaId }),
    setPaused: (paused) =>
      d.exec(
        [
          {
            type: "UPDATE_SETTINGS",
            now: d.now(),
            patch: { simulationPaused: paused },
            actor: actor(),
          },
        ],
        { type: "set-paused", paused },
      ),
    visit: (key) => {
      if (d.state().visited.includes(key)) return;
      d.exec([{ type: "VISIT", key }], { type: "visit", key });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Shared rendering                                                    */
/* ------------------------------------------------------------------ */

function Providers(props: {
  state: DemoState;
  actions: DemoActions;
  now: number;
  views: Record<FacilityId, FacilityView>;
  controls: FacilityControls;
  session: SessionInfo;
  zones: Record<string, ZoneState> | null;
  areas: AreaView[];
  children: ReactNode;
}) {
  const value = useMemo(() => ({ state: props.state, actions: props.actions }), [props.state, props.actions]);
  return (
    <SessionContext.Provider value={props.session}>
      <DemoContext.Provider value={value}>
        <ClockContext.Provider value={props.now}>
          <FacilityControlsContext.Provider value={props.controls}>
            <FacilityContext.Provider value={props.views}>
              <ZonesContext.Provider value={props.zones}>
                <AreasContext.Provider value={props.areas}>{props.children}</AreasContext.Provider>
              </ZonesContext.Provider>
            </FacilityContext.Provider>
          </FacilityControlsContext.Provider>
        </ClockContext.Provider>
      </DemoContext.Provider>
    </SessionContext.Provider>
  );
}

function SyncNotice({ message, onClose }: { message: string | null; onClose: () => void }) {
  if (!message) return null;
  return (
    <div role="alert" className="fixed inset-x-3 bottom-20 z-[60] mx-auto flex max-w-lg items-start gap-3 rounded-xl bg-navy-950 px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      <span className="flex-1">{message}</span>
      <button type="button" onClick={onClose} className="font-semibold underline underline-offset-2">
        Dismiss
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Server backend                                                      */
/* ------------------------------------------------------------------ */

/**
 * When someone last touched this page. Screens refresh by themselves every few
 * seconds, so the server needs to be told when a person was really there:
 * only that postpones the automatic sign-out.
 */
const activity = { last: 0 };

function useActivity() {
  useEffect(() => {
    const seen = () => void (activity.last = Date.now());
    seen();
    const events = ["pointerdown", "pointermove", "keydown", "scroll"] as const;
    for (const e of events) window.addEventListener(e, seen, { passive: true, capture: true });
    return () => {
      for (const e of events) window.removeEventListener(e, seen, { capture: true });
    };
  }, []);
}

type ApiData<T> = T & { error?: string; code?: string };

export async function api<T = unknown>(path: string, body?: unknown, more?: Record<string, string>): Promise<{ ok: boolean; status: number; data: ApiData<T> }> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? { ...more, ...(Date.now() - activity.last < 60_000 ? { "x-realpass-active": "1" } : {}) } : { "content-type": "application/json", "x-realpass": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  let data: ApiData<T>;
  try {
    data = (await res.json()) as ApiData<T>;
  } catch {
    data = { error: "The server sent an unexpected response." } as ApiData<T>;
  }
  return { ok: res.ok, status: res.status, data };
}

const POLL_MS = 2500;
/** A student without a pass has nothing to wait for. Most open screens are theirs, so this is most of the load. */
const QUIET_POLL_MS = 9000;
const ENDED = "You were signed out. Please sign in again.";
/** Shown only once the server has them. */
const WAITS = new Set<Command["type"]>(["start-secure-mode", "end-secure-mode", "check-area", "someone-there"]);

export function ServerDemoProvider({ initial, onExit, children }: { initial: Snapshot; onExit: (message?: string) => void; children: ReactNode }) {
  const [snap, setSnap] = useState(initial);
  const [state, setState] = useState(initial.state);
  const [notice, setNotice] = useState<string | null>(null);
  /** When the server last answered, by its own clock. Places go back to "unknown" when that is too long ago. */
  const [heard, setHeard] = useState(initial.serverNow);
  /** When the last good copy came, once the connection is lost. */
  const [lostSince, setLostSince] = useState<number | null>(null);
  const [initialSkew] = useState(() => initial.serverNow - Date.now());
  const skewRef = useRef(initialSkew);
  const stateRef = useRef(state);
  const snapRef = useRef(snap);
  const pending = useRef(0);
  const epoch = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  useActivity();

  // Install this school's directory (people, places) before anything renders.
  applyDirectory(snap.directory);
  prepare(state);

  /** The version of what is on screen, as the server names it. Unknown after a change made here. */
  const have = useRef<string | undefined>(undefined);
  const accept = useCallback((s: Snapshot, version?: string) => {
    have.current = version;
    skewRef.current = s.serverNow - Date.now();
    snapRef.current = s;
    stateRef.current = s.state;
    setHeard(s.serverNow);
    setSnap(s);
    setState(s.state);
  }, []);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const [now, setNow] = useState(() => initial.serverNow + initial.state.clockOffset);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() + skewRef.current + stateRef.current.clockOffset), 1000);
    return () => window.clearInterval(id);
  }, []);

  const exitRef = useRef(onExit);
  useEffect(() => {
    exitRef.current = onExit;
  }, [onExit]);

  // Poll for changes made by other people, devices and (demo) the simulation.
  useEffect(() => {
    let stop = false;
    let last = Date.now();
    let good = Date.now();
    let failed = 0;
    // One miss is nothing. Two in a row, or the browser saying so, is a lost connection.
    const missed = () => ++failed >= 2 && setLostSince(good);
    const tick = async () => {
      if (stop || document.visibilityState === "hidden" || pending.current > 0) return;
      const { session, state: seen } = snapRef.current;
      const waiting = seen.passes.some((p) => p.studentId !== "anonymous" && (p.status === "active" || p.status === "pending"));
      if (session.role === "student" && !session.demo && !waiting && Date.now() - last < QUIET_POLL_MS) return;
      last = Date.now();
      const started = epoch.current;
      try {
        const r = await api<{ snapshot?: Snapshot; version?: string; unchanged?: boolean; serverNow?: number }>("/api/state", undefined, have.current ? { "x-realpass-have": have.current } : undefined);
        if (stop) return;
        if (r.status >= 500) return void missed();
        failed = 0;
        good = Date.now();
        setLostSince(null);
        // A poll that overlapped a change says nothing reliable; the next one will.
        if (started !== epoch.current || pending.current > 0) return;
        if (r.status === 401) return exitRef.current(ENDED);
        // The school just started requiring two-step sign-in: the start screen handles it.
        if (r.data.code === "two-step-setup") return window.location.reload();
        if (!r.ok) return;
        if (r.data.unchanged) {
          skewRef.current = r.data.serverNow! - Date.now();
          setHeard(r.data.serverNow!);
        } else if (r.data.snapshot) accept(r.data.snapshot, r.data.version);
      } catch {
        if (!stop) missed(); // keep showing the last copy
      }
    };
    const id = window.setInterval(tick, POLL_MS);
    const onVisible = () => {
      last = 0;
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    const onOffline = () => setLostSince(good);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onVisible);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onVisible);
    };
  }, [accept]);

  const run = useCallback((work: () => Promise<void>) => {
    have.current = undefined; // the screen shows the change before the server has it
    pending.current += 1;
    epoch.current += 1;
    queue.current = queue.current.then(async () => {
      try {
        await work();
      } catch {
        setNotice("Couldn't reach the RealPass server. Your last change may not be saved.");
      } finally {
        pending.current -= 1;
      }
    });
  }, []);

  const send = useCallback(
    (cmd: Command) =>
      run(async () => {
        const r = await api<{ snapshot: Snapshot }>("/api/commands", cmd);
        if (r.status === 401) return exitRef.current(ENDED);
        if (r.ok) {
          // Later queued changes are already applied locally; let the last one settle the view.
          if (pending.current === 1) accept(r.data.snapshot);
          return;
        }
        setNotice(r.data.error ?? "That change could not be saved.");
        const fresh = await api<{ snapshot: Snapshot }>("/api/state");
        if (fresh.ok) accept(fresh.data.snapshot);
      }),
    [run, accept],
  );

  const views = useMemo(() => facilityViews(state, { mode: snap.sim.mode, facilities: snap.sim.facilities } as SimState, now), [state, snap.sim, now]);
  const viewsRef = useRef(views);
  useEffect(() => {
    viewsRef.current = views;
  }, [views]);

  const areas = useMemo(() => snap.sim.areas.map((a) => onScreen(a, now, heard + state.clockOffset)), [snap, now, heard, state.clockOffset]);

  const [{ holder: depsRef, actions }] = useState(createActions);
  useLayoutEffect(() => {
    depsRef.current = {
      state: () => stateRef.current,
      now: () => Date.now() + skewRef.current + stateRef.current.clockOffset,
      readings: () => readingsFrom(viewsRef.current),
      exec: (local, cmd) => {
        // Nobody may think a school is in Secure Mode, or a place is checked, when only this screen says so.
        if (cmd && WAITS.has(cmd.type)) return send(cmd);
        const next = local.reduce(reducer, stateRef.current);
        stateRef.current = next;
        setState(next);
        if (cmd) send(cmd);
      },
      setRole: (role) => {
        if (!snapRef.current.session.canSwitchRole || role === stateRef.current.role) return;
        // Wait for the server: each role sees different (redacted) records, so
        // the new role's screens must not render from the old role's data.
        run(async () => {
          const r = await api<{ snapshot: Snapshot }>("/api/demo/switch-role", {
            role,
          });
          if (r.ok) accept(r.data.snapshot);
          else setNotice(r.data.error ?? "Couldn't switch roles.");
        });
      },
      reset: () => send({ type: "reset-demo" }),
    };
  });

  const controls = useMemo<FacilityControls>(
    () => ({
      correct: (id, observed, reason) => send({ type: "correct-occupancy", facilityId: id, observed, reason }),
      walkthrough: (id) => snapRef.current.sim.walkthrough?.[id] ?? viewsRef.current[id].occupancy,
    }),
    [send],
  );

  const session = useMemo<SessionInfo>(
    () => ({
      mode: "server",
      schoolCode: snap.session.schoolCode,
      schoolName: state.settings.general.schoolName || snap.session.schoolName,
      demo: snap.session.demo,
      userName: snap.session.userName,
      role: state.role,
      canSwitchRole: snap.session.canSwitchRole,
      hasPassword: snap.session.hasPassword,
      twoStepAvailable: snap.session.twoStepAvailable,
      simMode: snap.sim.mode,
      exit: () => {
        void api("/api/auth/logout", {}).finally(() => exitRef.current());
      },
    }),
    [snap.session, snap.sim.mode, state.settings.general.schoolName, state.role],
  );

  return (
    <Providers state={state} actions={actions} now={now} views={views} controls={controls} session={session} zones={snap.sim.zones ?? null} areas={areas}>
      {children}
      <SyncNotice message={notice} onClose={() => setNotice(null)} />
      {lostSince !== null && <LostNotice since={lostSince} />}
      {snap.session.idleMinutes > 0 && <IdleNotice minutes={snap.session.idleMinutes} />}
    </Providers>
  );
}

/** What is on the screen may be out of date, and nobody should have to guess that. */
function LostNotice({ since }: { since: number }) {
  return (
    <div role="status" className="fixed inset-x-3 top-3 z-[70] mx-auto max-w-lg rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink shadow-lg">
      <strong>Not connected.</strong> You&apos;re seeing RealPass as it was at {new Date(since).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}. Changes can&apos;t be saved right now. Trying again…
    </div>
  );
}

/** A warning about two minutes before the server signs out someone who has stopped using the page. */
function IdleNotice({ minutes }: { minutes: number }) {
  const [soon, setSoon] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setSoon(Date.now() - activity.last > (minutes - 2) * MIN), 1000);
    return () => window.clearInterval(id);
  }, [minutes]);
  if (!soon) return null;
  return (
    <div role="alertdialog" aria-label="Still there?" className="fixed inset-x-3 bottom-20 z-[60] mx-auto flex max-w-lg items-center gap-3 rounded-xl bg-navy-950 px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
      <span className="flex-1">Still there? You&apos;ll be signed out soon to keep this account safe.</span>
      <button type="button" onClick={() => void (activity.last = Date.now())} className="rounded-lg bg-white px-3 py-2 font-semibold text-navy-950">
        Stay signed in
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Local backend (offline preview)                                     */
/* ------------------------------------------------------------------ */

type LocalMsg = { type: "STEP"; real: number } | { type: "SET"; world: World };

function localReducer(world: World, msg: LocalMsg): World {
  return msg.type === "STEP" ? step(world, msg.real) : msg.world;
}

const storageKey = (code: string) => `realpass-preview:${code.toLowerCase()}`;

function freshLocalWorld(code: DemoCode, role: Role): World {
  const realNow = Date.now();
  const state = prepare(
    createInitialState(realNow, {
      customize: (s) => demoSchoolSettings(code, s),
    }),
  );
  state.role = role;
  return { state, sim: createSim(state, "simulated", realNow) };
}

/** `resume`: reopening after a reload keeps the role the person was last using. */
function loadLocalWorld(code: DemoCode, role: Role, resume: boolean): World {
  try {
    const raw = window.localStorage.getItem(storageKey(code));
    if (raw) {
      const saved = JSON.parse(raw) as { savedAt: number; world: World };
      const w = saved.world;
      const fresh = Date.now() - saved.savedAt < 3 * 60 * MIN;
      if (w.state.version === STATE_VERSION && w.state.schoolId === code.toLowerCase() && fresh) {
        const schoolNow = Date.now() + w.state.clockOffset;
        const end = lastBell(scheduleForDate(w.state.settings.schedule, schoolNow).periods);
        if (minuteOfDay(schoolNow) < end - 5) return { ...w, state: prepare({ ...w.state, role: resume ? w.state.role : role }) };
      }
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return freshLocalWorld(code, role);
}

export function LocalDemoProvider({ code, role, resume = false, onExit, children }: { code: DemoCode; role: Role; resume?: boolean; onExit: () => void; children: ReactNode }) {
  const dir = useMemo<SchoolDirectory>(() => demoDirectory(code), [code]);
  applyDirectory(dir);
  const [world, dispatch] = useReducer(localReducer, undefined, () => loadLocalWorld(code, role, resume));
  const worldRef = useRef(world);
  prepare(world.state);

  useEffect(() => {
    worldRef.current = world;
  }, [world]);

  // Save to this browser only: at most every 1.5 s (the simulation changes the
  // world every second, so a debounce would never fire) and when the page closes.
  const lastSaved = useRef(0);
  useEffect(() => {
    const save = () => {
      lastSaved.current = Date.now();
      try {
        window.localStorage.setItem(storageKey(code), JSON.stringify({ savedAt: Date.now(), world: worldRef.current }));
      } catch {
        /* storage full or unavailable: the preview still works for this visit */
      }
    };
    if (Date.now() - lastSaved.current >= 1500) save();
    const id = window.setTimeout(save, 1500);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pagehide", save);
    };
  }, [world, code]);

  const [now, setNow] = useState(() => Date.now() + world.state.clockOffset);
  useEffect(() => {
    const id = window.setInterval(() => {
      const real = Date.now();
      setNow(real + worldRef.current.state.clockOffset);
      const next = step(worldRef.current, real);
      worldRef.current = next;
      dispatch({ type: "SET", world: next });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const views = useMemo(() => facilityViews(world.state, world.sim, now), [world.state, world.sim, now]);
  const viewsRef = useRef(views);
  useEffect(() => {
    viewsRef.current = views;
  }, [views]);

  const set = useCallback((next: World) => {
    worldRef.current = next;
    dispatch({ type: "SET", world: next });
  }, []);

  const [{ holder: depsRef, actions }] = useState(createActions);
  useLayoutEffect(() => {
    depsRef.current = {
      state: () => worldRef.current.state,
      now: () => Date.now() + worldRef.current.state.clockOffset,
      readings: () => readingsFrom(viewsRef.current),
      exec: (local, _cmd, side) => {
        const w = worldRef.current;
        let sim = w.sim;
        const t = Date.now() + w.state.clockOffset;
        if (side?.kind === "check-area") {
          const place = areasNow(w, t).find((a) => a.id === side.areaId);
          if (place && !place.inView) set(checkArea(w, place, actorFor(w.state, w.state.role), t));
          return;
        }
        if (side?.kind === "chat-reply") sim = queueChatReply(sim, side.me, Date.now());
        if (side?.kind === "check-reply") sim = queueCheckReply(sim, side.me, side.floor, Date.now());
        set({ state: local.reduce(reducer, w.state), sim });
      },
      setRole: (r) =>
        set({
          ...worldRef.current,
          state: { ...worldRef.current.state, role: r },
        }),
      reset: () => {
        const next = freshLocalWorld(code, worldRef.current.state.role);
        setNow(Date.now() + next.state.clockOffset);
        set(next);
      },
    };
  });

  const controls = useMemo<FacilityControls>(
    () => ({
      correct: (id, observed, reason) => {
        const w = worldRef.current;
        const t = Date.now() + w.state.clockOffset;
        set(correctOccupancy(w, id, observed, reason, actorFor(w.state, w.state.role), t));
      },
      walkthrough: (id) => simWalkthrough(worldRef.current.sim, id) ?? 0,
    }),
    [set],
  );

  // The same as a server shows (server/snapshot.ts).
  const as = world.state.role;
  const minute = Math.floor(now / MIN);
  const shown = useMemo(() => withoutBathroomVisits(world.state, minute * MIN, as === "student" ? PERSONA.studentId : undefined), [world.state, minute, as]);
  const areas = useMemo(() => (as === "student" ? [] : areasNow(world, now)), [world, now, as]);

  const session = useMemo<SessionInfo>(
    () => ({
      mode: "local",
      schoolCode: dir.school.code,
      schoolName: world.state.settings.general.schoolName,
      demo: true,
      userName: "",
      role: world.state.role,
      canSwitchRole: true,
      hasPassword: false,
      twoStepAvailable: false,
      simMode: "simulated",
      exit: onExit,
    }),
    [dir.school.code, world.state.settings.general.schoolName, world.state.role, onExit],
  );

  return (
    <Providers state={shown} actions={actions} now={now} views={views} controls={controls} session={session} zones={world.state.role === "admin" ? (world.sim.zones ?? null) : null} areas={areas}>
      {children}
    </Providers>
  );
}
