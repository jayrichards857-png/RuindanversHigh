/**
 * Server-side authorization and execution of commands. The server decides who
 * is acting (from the session, never from the request), checks that the
 * person may do this to this record, then builds the reducer action itself.
 */
import { COMMAND_ROLES, DEMO_ONLY, ValidationError, type Command } from "@/lib/commands";
import { whyNotCheck } from "@/lib/areas";
import { areasNow, checkArea, checkRequest, correctOccupancy, queueChatReply, queueCheckReply, readings, type World } from "@/lib/engine";
import { resolvePolicy } from "@/lib/policy";
import { reducer, type Action, type Actor } from "@/lib/reducer";
import { DESTINATIONS, FACILITIES, findTeacher, getStudent, PERSONA, STUDENTS } from "@/lib/school";
import { actorFor, chatIdentity } from "@/lib/actors";
import type { DemoState, FacilityId, Pass, Settings } from "@/lib/types";
import { reportPlaceName } from "@/lib/reports";
import { signInRules } from "@/lib/sign-in-rules";
import { HttpError } from "./errors";
import type { UnitContext } from "./schools";
import { secretsReady } from "./secrets";
import { monitorSees } from "./snapshot";
import { SIMULATION_KEYS, checkPatchKeys, validatePolicy, validateSettings } from "./validate-settings";

const forbid = (msg = "You don't have permission to do that."): never => {
  throw new HttpError(403, msg);
};
const notFound = (what: string): never => {
  throw new HttpError(404, `${what} not found.`);
};

export interface CommandResult {
  world: World;
  /** Set when the command needs the whole school reloaded (demo reset). */
  reset?: boolean;
}

export function executeCommand(ctx: UnitContext, cmd: Command, isDemoSchool: boolean): CommandResult {
  const { session, now, realNow } = ctx;
  let world = ctx.world;
  const role = session.role;
  if (!COMMAND_ROLES[cmd.type].includes(role)) forbid();
  if (DEMO_ONLY.includes(cmd.type) && !isDemoSchool) forbid("Simulation controls exist only in demo schools.");

  const state = world.state;
  const actor: Actor = { ...actorFor(state, role), id: session.userId };
  const myTeacher = role === "teacher" ? PERSONA.teacherId : null;
  const myStudent = role === "student" ? PERSONA.studentId : null;
  const settings = state.settings;

  const pass = (id: string): Pass => state.passes.find((p) => p.id === id) ?? notFound("Pass");
  /** Staff may act on a pass: administrators on any, teachers on their own class. */
  const staffPass = (id: string): Pass => {
    const p = pass(id);
    if (role === "admin") return p;
    if (role === "teacher" && p.teacherId === myTeacher) return p;
    return forbid("That pass belongs to another class.");
  };
  const ownPass = (id: string): Pass => {
    const p = pass(id);
    if (p.studentId !== myStudent) forbid("That pass belongs to someone else.");
    return p;
  };
  /** A place the school has now. One that was removed can still be named, but not used. */
  const place = (id: string) => DESTINATIONS.find((d) => d.id === id) ?? notFound("Destination");
  const by = role === "admin" ? "admin" : "teacher";
  const act = (...actions: Action[]) => {
    world = { ...world, state: actions.reduce(reducer, world.state) };
  };
  const autoDecideAt = isDemoSchool && settings.autoDecideSeconds > 0 ? now + settings.autoDecideSeconds * 1000 : undefined;

  switch (cmd.type) {
    case "request-pass": {
      if (!myStudent || !STUDENTS.some((s) => s.id === myStudent)) forbid("Your account isn't linked to a student record.");
      const dest = place(cmd.destinationId);
      const existing = state.passes.find((p) => p.studentId === myStudent && (p.status === "pending" || p.status === "active"));
      if (existing) throw new HttpError(409, "You already have a pass in progress.");
      const teacherId = cmd.teacherId || getStudent(myStudent!).teacherId;
      const teacher = findTeacher(teacherId);
      if (!teacher || teacher.left) throw new HttpError(400, "Choose whose class you are in right now.");
      const policy = resolvePolicy(state, myStudent!, dest.id, now, { teacherId });
      if (policy.requestBlocks.length && !(cmd.urgent && policy.requestBlocks.every((b) => !["closed", "disabled"].includes(b.code)))) {
        throw new HttpError(409, policy.requestBlocks[0].message);
      }
      act({
        type: "REQUEST",
        now,
        studentId: myStudent!,
        teacherId,
        destinationId: dest.id,
        reason: cmd.reason,
        note: cmd.note,
        urgent: cmd.urgent,
        autoDecideAt,
        occupancy: readings(world, now)[dest.id as FacilityId],
      });
      if (world.state === state) throw new HttpError(409, "This bathroom is full right now. Please wait and try again.");
      return { world };
    }
    case "approve":
    case "deny": {
      const p = staffPass(cmd.passId);
      if (p.status !== "pending") throw new HttpError(409, "This request has already been decided.");
      if (cmd.type === "approve" && cmd.override && !settings.autoApproval.staffCanApproveFull && role !== "admin") forbid("Only administrators can approve a request to a full bathroom.");
      act({ type: "DECIDE", now, passId: p.id, approve: cmd.type === "approve", by, actor, reason: cmd.reason, override: cmd.type === "approve" ? cmd.override : undefined });
      return { world };
    }
    case "request-info":
      act({ type: "REQUEST_INFO", now, passId: staffPass(cmd.passId).id, question: cmd.question, actor });
      return { world };
    case "answer-info":
      act({ type: "ANSWER_INFO", now, passId: ownPass(cmd.passId).id, answer: cmd.answer, autoDecideAt });
      return { world };
    case "cancel":
      act({ type: "CANCEL", now, passId: ownPass(cmd.passId).id });
      return { world };
    case "return":
      if (!settings.permissions.studentSelfReturn) forbid("Your school has turned off student check-in. Your teacher will end the pass.");
      act({ type: "RETURN", now, passId: ownPass(cmd.passId).id, by: "student" });
      return { world };
    case "end-pass": {
      if (role === "teacher" && !settings.permissions.teacherEndPasses) forbid("Your school doesn't let teachers end passes.");
      act({ type: "RETURN", now, passId: staffPass(cmd.passId).id, by, actor, reason: cmd.reason });
      return { world };
    }
    case "verify":
      act({ type: "VERIFY", now, passId: staffPass(cmd.passId).id, actor });
      return { world };
    case "extend":
      if (role === "teacher" && !settings.permissions.teacherGrantExtensions) forbid("Your school doesn't let teachers extend passes.");
      act({ type: "EXTEND", now, passId: staffPass(cmd.passId).id, minutes: cmd.minutes, actor, reason: cmd.reason });
      return { world };
    case "hold":
      act({ type: "HOLD_ESCALATION", now, passId: staffPass(cmd.passId).id, actor, reason: cmd.reason });
      return { world };

    case "update-settings": {
      const patch = cmd.patch as Record<string, unknown>;
      checkPatchKeys(patch);
      const keys = Object.keys(patch) as (keyof Settings)[];
      if (!isDemoSchool && keys.some((k) => SIMULATION_KEYS.includes(k))) forbid("Simulation settings exist only in demo schools.");
      // In a demo school anyone may adjust the simulation itself (not the school's rules).
      const simulationOnly = isDemoSchool && keys.length > 0 && keys.every((k) => SIMULATION_KEYS.includes(k));
      if ((role === "student" || role === "monitor") && !simulationOnly) forbid();
      if (role === "teacher" && !simulationOnly) {
        if (keys.length !== 1 || keys[0] !== "classLimits" || !settings.permissions.teacherSetClassLimit) forbid("Teachers can only change their own class limit.");
        const next = patch.classLimits as Record<string, number>;
        const changedKeys = new Set([...Object.keys(next ?? {}), ...Object.keys(settings.classLimits)].filter((k) => next?.[k] !== settings.classLimits[k]));
        if ([...changedKeys].some((k) => k !== myTeacher)) forbid("Teachers can only change their own class limit.");
      }
      validateSettings({ ...settings, ...patch });
      if (keys.includes("signIn")) {
        if (isDemoSchool) forbid("Demo schools have no passwords, so these settings exist only in real schools.");
        const next = signInRules(patch.signIn as Settings["signIn"]);
        if (next.twoStep !== signInRules(settings.signIn).twoStep && next.twoStep !== "off") {
          if (!secretsReady()) throw new HttpError(409, "This server isn't set up for two-step sign-in yet. Whoever runs it needs to add REALPASS_SECRET_KEY.");
          if (!session.twoStep) throw new HttpError(409, "Turn on two-step sign-in for your own account first (Settings, Your account). That way you can't lock yourself out.");
        }
      }
      act({ type: "UPDATE_SETTINGS", now, patch: patch as Partial<Settings>, actor, reason: cmd.reason });
      return { world };
    }
    case "update-policy": {
      const current = settings.policies[cmd.destinationId] ?? notFound("Destination");
      const merged = { ...current, ...cmd.patch };
      validatePolicy(merged, "policy");
      act({ type: "UPDATE_POLICY", now, destinationId: cmd.destinationId, patch: cmd.patch, actor, reason: cmd.reason });
      return { world };
    }
    case "alert": {
      const a = state.alerts.find((x) => x.id === cmd.alertId) ?? notFound("Alert");
      if (role === "teacher" && !(a.scope === "class" && a.teacherId === myTeacher)) forbid("That alert is for administrators.");
      act({ type: "ALERT_ACTION", now, alertId: a.id, op: cmd.op, actor, assignee: cmd.assignee, note: cmd.note });
      return { world };
    }
    case "publish-announcement":
      if (cmd.announcement.destinationId) place(cmd.announcement.destinationId);
      act({ type: "PUBLISH_ANNOUNCEMENT", now, announcement: cmd.announcement, actor });
      return { world };
    case "withdraw-announcement":
      if (!state.announcements.some((a) => a.id === cmd.id)) notFound("Announcement");
      act({ type: "WITHDRAW_ANNOUNCEMENT", now, id: cmd.id, actor });
      return { world };
    case "add-exception": {
      const st = getStudent(cmd.exception.studentId) ?? notFound("Student");
      if (role === "teacher") {
        if (st.teacherId !== myTeacher) forbid("Teachers can only add exceptions for their own class.");
        if (!["extended-time", "limit-exempt", "auto-approve"].includes(cmd.exception.kind)) forbid("Accommodations and daily limits are set by administrators.");
      }
      act({ type: "ADD_EXCEPTION", now, exception: cmd.exception, actor });
      return { world };
    }
    case "revoke-exception":
      if (!state.exceptions.some((e) => e.id === cmd.id)) notFound("Exception");
      act({ type: "REVOKE_EXCEPTION", now, id: cmd.id, actor, note: cmd.note });
      return { world };
    case "review-exception":
      if (!state.exceptions.some((e) => e.id === cmd.id)) notFound("Exception");
      act({ type: "REVIEW_EXCEPTION", now, id: cmd.id, actor, note: cmd.note, reviewAt: cmd.reviewAt });
      return { world };
    case "set-coverage":
    case "end-coverage": {
      if (!findTeacher(cmd.teacherId)) notFound("Teacher");
      if (role === "teacher" && cmd.teacherId !== myTeacher) forbid("Teachers can only set coverage for their own class.");
      if (cmd.type === "set-coverage") act({ type: "SET_COVERAGE", now, teacherId: cmd.teacherId, substitute: cmd.substitute, reason: cmd.reason, actor });
      else act({ type: "END_COVERAGE", now, teacherId: cmd.teacherId, actor });
      return { world };
    }
    case "mark-read":
      act({ type: "MARK_READ", role, ids: cmd.ids });
      return { world };
    case "chat-send": {
      const me = chatIdentity(state);
      if (!me) forbid();
      act({ type: "CHAT_SEND", now, author: me!.name, authorRole: me!.role, text: cmd.text }, { type: "CHAT_READ", role: me!.key, at: now });
      world = { ...world, sim: queueChatReply(world.sim, me!.name, realNow) };
      return { world };
    }
    case "chat-read": {
      const me = chatIdentity(state);
      if (me) act({ type: "CHAT_READ", role: me.key, at: now });
      return { world };
    }
    case "ask-staff-to-check": {
      const me = chatIdentity(state);
      const a = state.alerts.find((x) => x.id === cmd.alertId) ?? notFound("Alert");
      if (role === "teacher" && !(a.scope === "class" && a.teacherId === myTeacher)) forbid("That alert is for administrators.");
      const req = checkRequest(state, a.id);
      if (!me || !req) forbid();
      act(
        { type: "CHAT_SEND", now, author: me!.name, authorRole: me!.role, text: req!.text },
        { type: "ALERT_ACTION", now, alertId: a.id, op: "acknowledge", actor, note: "Asked staff to check in Teacher Chat" },
      );
      world = { ...world, sim: queueCheckReply(world.sim, me!.name, req!.floor, realNow) };
      return { world };
    }
    case "report": {
      if (!reportPlaceName(cmd.placeId)) notFound("Place");
      if (cmd.kind === "other" && !cmd.note?.trim()) throw new HttpError(400, "Say what you saw.");
      // Only about passes a hall monitor can see.
      if (cmd.passId && !monitorSees(pass(cmd.passId), now)) notFound("Pass");
      act({ type: "REPORT", now, actor, kind: cmd.kind, placeId: cmd.placeId, note: cmd.note, passId: cmd.passId });
      return { world };
    }
    case "correct-occupancy":
      if (!FACILITIES.some((f) => f.id === cmd.facilityId)) notFound("Bathroom");
      world = correctOccupancy(world, cmd.facilityId, cmd.observed, cmd.reason, actor, now);
      return { world };
    case "start-secure-mode":
      if (state.secure) throw new HttpError(409, "Emergency Secure Mode is already on.");
      act({ type: "SECURE_START", now, actor, drill: cmd.drill, note: cmd.note });
      return { world };
    case "end-secure-mode":
      if (!state.secure) throw new HttpError(409, "Emergency Secure Mode is already off.");
      act({ type: "SECURE_END", now, actor, note: cmd.note });
      return { world };
    case "check-area":
    case "someone-there": {
      const place = areasNow(world, now).find((a) => a.id === cmd.areaId) ?? notFound("Place");
      if (cmd.type === "someone-there") {
        act({ type: "SOMEONE_THERE", now, actor, areaId: place.id, name: place.name });
        return { world };
      }
      const why = whyNotCheck(state, role);
      if (why) forbid(why);
      // A camera that still sees someone may well see the person holding the phone.
      if (place.inView) throw new HttpError(409, `${place.basis} It can't be marked empty while someone is noticed there. If that was you, step out of view, wait a minute and try again.`);
      return { world: checkArea(world, place, actor, now) };
    }
    case "set-paused":
      act({ type: "UPDATE_SETTINGS", now, patch: { simulationPaused: cmd.paused }, actor });
      return { world };
    case "reset-demo":
      return { world, reset: true };
    case "visit":
      act({ type: "VISIT", key: cmd.key });
      return { world };
    default:
      throw new ValidationError("Unknown command");
  }
}

export type { DemoState };
