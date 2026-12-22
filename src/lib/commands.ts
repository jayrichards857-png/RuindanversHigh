/**
 * Everything a signed-in person can ask the server to do. The browser sends
 * one of these; the server validates it, checks the person's role and school,
 * builds the reducer action itself (actor, student, time) and saves the result.
 * The browser never chooses who it is acting as.
 */
import { REPORT_KIND_IDS, type ReportKind } from "./reports";
import type { Announcement, DestinationPolicy, ExceptionKind, FacilityId, Role, Settings, StudentException } from "./types";

export type AlertOp = "acknowledge" | "assign" | "resolve" | "reopen" | "note";

export type Command =
  | { type: "request-pass"; destinationId: string; teacherId?: string; reason: string; note?: string; urgent?: boolean }
  | { type: "approve"; passId: string; override?: boolean; reason?: string }
  | { type: "deny"; passId: string; reason: string }
  | { type: "request-info"; passId: string; question: string }
  | { type: "answer-info"; passId: string; answer: string }
  | { type: "cancel"; passId: string }
  | { type: "return"; passId: string }
  | { type: "end-pass"; passId: string; reason?: string }
  | { type: "verify"; passId: string }
  | { type: "extend"; passId: string; minutes: number; reason?: string }
  | { type: "hold"; passId: string; reason: string }
  | { type: "update-settings"; patch: Partial<Settings>; reason?: string }
  | { type: "update-policy"; destinationId: string; patch: Partial<DestinationPolicy>; reason?: string }
  | { type: "alert"; alertId: string; op: AlertOp; assignee?: string; note?: string }
  | { type: "publish-announcement"; announcement: Omit<Announcement, "id" | "createdAt" | "createdBy"> }
  | { type: "withdraw-announcement"; id: string }
  | { type: "add-exception"; exception: Omit<StudentException, "id" | "createdAt" | "history" | "authorizedBy"> }
  | { type: "revoke-exception"; id: string; note: string }
  | { type: "review-exception"; id: string; note: string; reviewAt?: number }
  | { type: "set-coverage"; teacherId: string; substitute: string; reason: string }
  | { type: "end-coverage"; teacherId: string }
  | { type: "mark-read"; ids: string[] }
  | { type: "chat-send"; text: string }
  | { type: "chat-read" }
  | { type: "ask-staff-to-check"; alertId: string }
  | { type: "report"; kind: ReportKind; placeId: string; note?: string; passId?: string }
  | { type: "correct-occupancy"; facilityId: FacilityId; observed: number; reason: string }
  | { type: "start-secure-mode"; drill: boolean; note?: string }
  | { type: "end-secure-mode"; note?: string }
  | { type: "check-area"; areaId: string; wentAndLooked: true }
  | { type: "someone-there"; areaId: string }
  | { type: "set-paused"; paused: boolean }
  | { type: "reset-demo" }
  | { type: "visit"; key: string };

export type CommandType = Command["type"];

/** Who may send each command at all. Finer checks (own class, own pass, permissions) happen on the server. */
export const COMMAND_ROLES: Record<CommandType, Role[]> = {
  "request-pass": ["student"],
  approve: ["teacher", "admin"],
  deny: ["teacher", "admin"],
  "request-info": ["teacher", "admin"],
  "answer-info": ["student"],
  cancel: ["student"],
  return: ["student"],
  "end-pass": ["teacher", "admin"],
  verify: ["teacher", "admin"],
  extend: ["teacher", "admin"],
  hold: ["teacher", "admin"],
  "update-settings": ["student", "teacher", "monitor", "admin"],
  "update-policy": ["admin"],
  alert: ["teacher", "admin"],
  "publish-announcement": ["admin"],
  "withdraw-announcement": ["admin"],
  "add-exception": ["teacher", "admin"],
  "revoke-exception": ["admin"],
  "review-exception": ["admin"],
  "set-coverage": ["teacher", "admin"],
  "end-coverage": ["teacher", "admin"],
  "mark-read": ["student", "teacher", "monitor", "admin"],
  "chat-send": ["teacher", "admin"],
  "chat-read": ["teacher", "admin"],
  "ask-staff-to-check": ["teacher", "admin"],
  report: ["monitor"],
  "correct-occupancy": ["admin"],
  "start-secure-mode": ["admin"],
  "end-secure-mode": ["admin"],
  "check-area": ["teacher", "monitor", "admin"],
  "someone-there": ["teacher", "monitor", "admin"],
  "set-paused": ["student", "teacher", "monitor", "admin"],
  "reset-demo": ["student", "teacher", "monitor", "admin"],
  visit: ["student", "teacher", "monitor", "admin"],
};

/** Commands that only make sense in a demo school (simulation controls). */
export const DEMO_ONLY: CommandType[] = ["set-paused", "reset-demo"];

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

type Obj = Record<string, unknown>;

const fail = (msg: string): never => {
  throw new ValidationError(msg);
};

export function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function str(o: Obj, key: string, opts: { max?: number; min?: number; optional?: boolean; pattern?: RegExp } = {}): string | undefined {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return undefined;
    return fail(`${key} is required`);
  }
  if (typeof v !== "string") return fail(`${key} must be text`);
  const t = v.trim();
  if (opts.min !== undefined && t.length < opts.min) return fail(`${key} must be at least ${opts.min} characters`);
  if (t.length > (opts.max ?? 500)) return fail(`${key} is too long`);
  if (opts.pattern && !opts.pattern.test(t)) return fail(`${key} is not valid`);
  return t;
}

export function num(o: Obj, key: string, opts: { min?: number; max?: number; optional?: boolean; int?: boolean } = {}): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    return fail(`${key} is required`);
  }
  if (typeof v !== "number" || !Number.isFinite(v)) return fail(`${key} must be a number`);
  if (opts.int && !Number.isInteger(v)) return fail(`${key} must be a whole number`);
  if (opts.min !== undefined && v < opts.min) return fail(`${key} must be at least ${opts.min}`);
  if (opts.max !== undefined && v > opts.max) return fail(`${key} must be at most ${opts.max}`);
  return v;
}

export function bool(o: Obj, key: string, optional = true): boolean | undefined {
  const v = o[key];
  if (v === undefined || v === null) return optional ? undefined : fail(`${key} is required`);
  if (typeof v !== "boolean") return fail(`${key} must be true or false`);
  return v;
}

export function oneOf<T extends string>(o: Obj, key: string, values: readonly T[], optional = false): T | undefined {
  const v = o[key];
  if (v === undefined || v === null) return optional ? undefined : fail(`${key} is required`);
  if (typeof v !== "string" || !values.includes(v as T)) return fail(`${key} is not one of the allowed values`);
  return v as T;
}

const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const id = (o: Obj, key: string) => str(o, key, { max: 80, pattern: ID })!;
const text = (o: Obj, key: string, max = 500) => str(o, key, { max })!;
const optText = (o: Obj, key: string, max = 500) => str(o, key, { max, optional: true });

const EXCEPTION_KINDS: ExceptionKind[] = ["accommodation", "extended-time", "limit-exempt", "auto-approve", "daily-limit"];

/** Checks the shape of an incoming command. Settings and policy patches are checked in depth on the server. */
export function parseCommand(input: unknown): Command {
  if (!isObj(input)) return fail("Request body must be a JSON object");
  const o = input;
  const type = str(o, "type", { max: 40 }) as CommandType;
  switch (type) {
    case "request-pass":
      return { type, destinationId: id(o, "destinationId"), teacherId: str(o, "teacherId", { max: 80, pattern: ID, optional: true }), reason: text(o, "reason", 200), note: optText(o, "note", 500), urgent: bool(o, "urgent") };
    case "approve":
      return { type, passId: id(o, "passId"), override: bool(o, "override"), reason: optText(o, "reason") };
    case "deny":
      return { type, passId: id(o, "passId"), reason: text(o, "reason", 300) };
    case "request-info":
      return { type, passId: id(o, "passId"), question: text(o, "question", 300) };
    case "answer-info":
      return { type, passId: id(o, "passId"), answer: text(o, "answer", 500) };
    case "cancel":
    case "return":
    case "verify":
      return { type, passId: id(o, "passId") };
    case "end-pass":
      return { type, passId: id(o, "passId"), reason: optText(o, "reason") };
    case "extend":
      return { type, passId: id(o, "passId"), minutes: num(o, "minutes", { min: 1, max: 30, int: true })!, reason: optText(o, "reason") };
    case "hold":
      return { type, passId: id(o, "passId"), reason: text(o, "reason", 300) };
    case "update-settings": {
      if (!isObj(o.patch)) return fail("patch must be an object");
      return { type, patch: o.patch as Partial<Settings>, reason: optText(o, "reason") };
    }
    case "update-policy": {
      if (!isObj(o.patch)) return fail("patch must be an object");
      return { type, destinationId: id(o, "destinationId"), patch: o.patch as Partial<DestinationPolicy>, reason: optText(o, "reason") };
    }
    case "alert":
      return { type, alertId: id(o, "alertId"), op: oneOf(o, "op", ["acknowledge", "assign", "resolve", "reopen", "note"] as const)!, assignee: optText(o, "assignee", 120), note: optText(o, "note") };
    case "publish-announcement": {
      const a = o.announcement;
      if (!isObj(a)) return fail("announcement must be an object");
      return {
        type,
        announcement: {
          title: text(a, "title", 120),
          body: text(a, "body", 1000),
          audience: oneOf(a, "audience", ["everyone", "students", "staff"] as const)!,
          severity: oneOf(a, "severity", ["info", "warning", "critical"] as const)!,
          destinationId: str(a, "destinationId", { max: 80, pattern: ID, optional: true }),
          expiresAt: num(a, "expiresAt", { min: 0 })!,
        },
      };
    }
    case "report":
      return { type, kind: oneOf(o, "kind", REPORT_KIND_IDS)!, placeId: id(o, "placeId"), note: optText(o, "note", 300), passId: str(o, "passId", { max: 80, pattern: ID, optional: true }) };
    case "withdraw-announcement":
      return { type, id: id(o, "id") };
    case "add-exception": {
      const e = o.exception;
      if (!isObj(e)) return fail("exception must be an object");
      return {
        type,
        exception: {
          studentId: id(e, "studentId"),
          kind: oneOf(e, "kind", EXCEPTION_KINDS)!,
          extraMinutes: num(e, "extraMinutes", { min: 0, max: 30, optional: true }),
          dailyLimit: num(e, "dailyLimit", { min: 0, max: 20, int: true, optional: true }),
          reason: text(e, "reason", 500),
          effectiveFrom: num(e, "effectiveFrom", { min: 0 })!,
          expiresAt: num(e, "expiresAt", { min: 0, optional: true }),
          reviewAt: num(e, "reviewAt", { min: 0, optional: true }),
        },
      };
    }
    case "revoke-exception":
      return { type, id: id(o, "id"), note: text(o, "note", 500) };
    case "review-exception":
      return { type, id: id(o, "id"), note: text(o, "note", 500), reviewAt: num(o, "reviewAt", { min: 0, optional: true }) };
    case "set-coverage":
      return { type, teacherId: id(o, "teacherId"), substitute: text(o, "substitute", 80), reason: text(o, "reason", 300) };
    case "end-coverage":
      return { type, teacherId: id(o, "teacherId") };
    case "mark-read": {
      if (!Array.isArray(o.ids) || o.ids.length > 300) return fail("ids must be a list of up to 300 items");
      const ids = o.ids.map((x) => (typeof x === "string" && x.length <= 120 ? x : fail("ids must be text")));
      return { type, ids };
    }
    case "chat-send":
      return { type, text: text(o, "text", 1000) };
    case "chat-read":
    case "reset-demo":
      return { type };
    case "ask-staff-to-check":
      return { type, alertId: id(o, "alertId") };
    case "correct-occupancy":
      return { type, facilityId: id(o, "facilityId"), observed: num(o, "observed", { min: 0, max: 50, int: true })!, reason: text(o, "reason", 300) };
    case "start-secure-mode":
      return { type, drill: bool(o, "drill", false)!, note: optText(o, "note", 300) };
    case "end-secure-mode":
      return { type, note: optText(o, "note", 300) };
    case "check-area":
      if (o.wentAndLooked !== true) return fail("Only someone who went there and looked can mark a place empty");
      return { type, areaId: id(o, "areaId"), wentAndLooked: true };
    case "someone-there":
      return { type, areaId: id(o, "areaId") };
    case "set-paused":
      return { type, paused: bool(o, "paused", false)! };
    case "visit":
      return { type, key: text(o, "key", 80) };
    default:
      return fail("Unknown command");
  }
}
