/**
 * What sensors and edge gateways may send, version 1.0. The same rules are
 * written as a JSON schema in edge/contract, and both sides are tested against
 * the examples there.
 *
 * Everything is refused unless it is listed here. That is the point: there is
 * no field a picture, a name or a face could travel in. The school is never in
 * a message. The device's key decides it.
 */
import { ValidationError, isObj } from "./commands";
import type { Reliability } from "./types";

export const SCHEMA_VERSION = "1.0";
export const MAX_BATCH = 200;
/** Older events are refused: too late to correct a count, and nobody would look at them. */
export const MAX_AGE_MS = 24 * 60 * 60_000;
/** A clock may be this far ahead. */
export const MAX_AHEAD_MS = 2 * 60_000;
/** A device that sent a heartbeat before, and then nothing for this long, is offline. */
export const HEARTBEAT_LOST_MS = 3 * 60_000;

export const EVENT_TYPES = ["doorway.crossing", "area.occupancy", "flow.totals", "camera.status", "safety.signal"] as const;
export type EdgeEventType = (typeof EVENT_TYPES)[number];

export const CAMERA_STATUS = ["online", "offline", "degraded", "obstructed", "moved", "dark", "frozen"] as const;
export type CameraStatus = (typeof CAMERA_STATUS)[number];

export const SAFETY_KINDS = ["crowd-formation", "fall-candidate", "zone-violation"] as const;
export type SafetyKind = (typeof SAFETY_KINDS)[number];

export type EventData =
  | { type: "doorway.crossing"; direction: "entry" | "exit" }
  | { type: "area.occupancy"; occupancy: number; reliability: Reliability }
  | { type: "flow.totals"; windowS: number; in: number; out: number }
  | { type: "camera.status"; status: CameraStatus }
  | { type: "safety.signal"; kind: SafetyKind; confidence: number };

export interface EdgeEvent {
  id: string;
  /** A bathroom's id (doorway sensors), a zone's id (gateways), or a camera's id (camera.status). */
  zoneId: string;
  at: number;
  data: EventData;
  processing: { location: "edge-gateway" | "camera" | "sensor"; model?: string; modelVersion?: string } | null;
  test: boolean;
}

/** Why one event was not used. The sender drops it: sending it again would not help. */
export type RejectCode = "invalid" | "too_old" | "in_future" | "unknown_zone" | "not_allowed_here" | "module_not_active";
export interface Rejected {
  event_id: string;
  code: RejectCode;
  message: string;
}

class Bad extends Error {
  readonly code: RejectCode;
  constructor(code: RejectCode, message: string) {
    super(message);
    this.code = code;
  }
}

type Obj = Record<string, unknown>;
const bad = (message: string, code: RejectCode = "invalid"): never => {
  throw new Bad(code, message);
};

/** Refuses a message with a field that is not on the list. */
export function onlyKeys(o: Obj, allowed: readonly string[], what: string) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new ValidationError(`Unknown field in ${what}: ${k.slice(0, 60)}. Only counts and device status are accepted.`);
}

const only = (o: Obj, allowed: readonly string[], what: string) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`Unknown field in ${what}: ${k.slice(0, 60)}`);
};
const text = (o: Obj, key: string, pattern: RegExp, what = key): string => {
  const v = o[key];
  return typeof v === "string" && pattern.test(v) ? v : bad(`${what} is not valid`);
};
const whole = (o: Obj, key: string, min: number, max: number): number => {
  const v = o[key];
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : bad(`${key} must be a whole number from ${min} to ${max}`);
};
const choice = <T extends string>(o: Obj, key: string, values: readonly T[]): T => (values.includes(o[key] as T) ? (o[key] as T) : bad(`${key} is not one of the allowed values`));

const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ZONE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const VERSION = /^[A-Za-z0-9 _.:+-]{1,60}$/;
/** ISO 8601 with a time zone, so a device can't be hours off without anyone noticing. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export function parseTime(v: unknown): number | null {
  if (typeof v !== "string" || !ISO.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

const DATA_KEYS: Record<EdgeEventType, string[]> = {
  "doorway.crossing": ["direction"],
  "area.occupancy": ["occupancy", "reliability"],
  "flow.totals": ["window_s", "in", "out"],
  "camera.status": ["status"],
  "safety.signal": ["kind", "confidence"],
};

function parseData(type: EdgeEventType, raw: unknown): EventData {
  if (!isObj(raw)) return bad("event_data must be an object");
  only(raw, DATA_KEYS[type], "event_data");
  switch (type) {
    case "doorway.crossing":
      return { type, direction: choice(raw, "direction", ["entry", "exit"] as const) };
    case "area.occupancy":
      return { type, occupancy: whole(raw, "occupancy", 0, 2000), reliability: choice(raw, "reliability", ["high", "medium", "low"] as const) };
    case "flow.totals":
      return { type, windowS: whole(raw, "window_s", 10, 3600), in: whole(raw, "in", 0, 5000), out: whole(raw, "out", 0, 5000) };
    case "camera.status":
      return { type, status: choice(raw, "status", CAMERA_STATUS) };
    case "safety.signal": {
      const confidence = raw.confidence;
      if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return bad("confidence must be from 0 to 1");
      return { type, kind: choice(raw, "kind", SAFETY_KINDS), confidence };
    }
  }
}

function parseEvent(raw: unknown, now: number): EdgeEvent {
  if (!isObj(raw)) return bad("Each event must be an object");
  only(raw, ["event_id", "zone_id", "event_type", "event_timestamp", "event_data", "processing", "test"], "event");
  const id = text(raw, "event_id", EVENT_ID);
  const type = choice(raw, "event_type", EVENT_TYPES);
  const zoneId = text(raw, "zone_id", ZONE_ID);
  const at = parseTime(raw.event_timestamp) ?? bad("event_timestamp must be ISO 8601 with a time zone, for example 2026-12-22T15:00:00Z");
  if (at > now + MAX_AHEAD_MS) bad("event_timestamp is in the future. Check the device's clock.", "in_future");
  if (at < now - MAX_AGE_MS) bad("The event is more than 24 hours old", "too_old");
  if (raw.test !== undefined && typeof raw.test !== "boolean") bad("test must be true or false");
  let processing: EdgeEvent["processing"] = null;
  if (raw.processing !== undefined) {
    if (!isObj(raw.processing)) return bad("processing must be an object");
    only(raw.processing, ["location", "model", "model_version"], "processing");
    processing = { location: choice(raw.processing, "location", ["edge-gateway", "camera", "sensor"] as const) };
    if (raw.processing.model !== undefined) processing.model = text(raw.processing, "model", VERSION);
    if (raw.processing.model_version !== undefined) processing.modelVersion = text(raw.processing, "model_version", VERSION);
  }
  return { id, zoneId, at, data: parseData(type, raw.event_data), processing, test: raw.test === true };
}

function checkEnvelope(body: unknown, keys: string[], what: string): Obj {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  onlyKeys(body, keys, what);
  if (body.schema_version !== SCHEMA_VERSION) throw new ValidationError(`schema_version must be "${SCHEMA_VERSION}"`);
  if (parseTime(body.sent_at) === null) throw new ValidationError("sent_at must be ISO 8601 with a time zone");
  return body;
}

/** A batch. One bad event does not hold up the rest: it is reported back and the sender drops it. */
export function parseBatch(body: unknown, now: number): { events: EdgeEvent[]; rejected: Rejected[]; sentAt: number } {
  const o = checkEnvelope(body, ["schema_version", "sent_at", "events"], "batch");
  if (!Array.isArray(o.events) || o.events.length > MAX_BATCH) throw new ValidationError(`events must be a list of up to ${MAX_BATCH} events`);
  const events: EdgeEvent[] = [];
  const rejected: Rejected[] = [];
  for (const raw of o.events) {
    try {
      events.push(parseEvent(raw, now));
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      const id = isObj(raw) && typeof raw.event_id === "string" ? raw.event_id.slice(0, 64) : "";
      rejected.push({ event_id: id, code: e.code, message: e.message });
    }
  }
  events.sort((a, b) => a.at - b.at);
  return { events, rejected, sentAt: parseTime(o.sent_at)! };
}

/* ------------------------------ Heartbeats ------------------------------ */

export interface CameraHealth {
  id: string;
  status: CameraStatus;
  fps?: number;
  frameAgeS?: number;
  latencyMs?: number;
  reconnects?: number;
}
export interface ModuleHealth {
  zoneId: string;
  module: string;
  status: "running" | "stopped" | "failed" | "no-model" | "too-slow";
  model?: string;
  modelVersion?: string;
  inferenceMs?: number;
}
/** Numbers about the box itself. */
export interface DeviceHealth {
  software?: string;
  hardware?: string;
  runtime?: string;
  uptimeS?: number;
  configVersion?: number;
  queue: { depth: number; oldestS: number };
  load?: { cpuPct?: number; memPct?: number; gpuPct?: number; tempC?: number; diskFreeMb?: number };
  throughputFps?: number;
  cameras: CameraHealth[];
  modules: ModuleHealth[];
  /** Milliseconds the device's clock is ahead of the server's (behind = negative). */
  clockSkewMs?: number;
}

const optNum = (o: Obj, key: string, min: number, max: number): number | undefined => {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new ValidationError(`${key} must be a number from ${min} to ${max}`);
  return v;
};
const optText = (o: Obj, key: string, max = 80): string | undefined => {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !v || v.length > max || !/^[\x20-\x7e]+$/.test(v)) throw new ValidationError(`${key} is not valid`);
  // An address or a sign-in for a camera has no business here.
  if (/:\/\/|@/.test(v)) throw new ValidationError(`${key} must not contain an address`);
  return v;
};
const list = (v: unknown, name: string, max: number): Obj[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || !v.every(isObj)) throw new ValidationError(`${name} must be a list of up to ${max} objects`);
  return v;
};
const pick = <T extends string>(o: Obj, key: string, values: readonly T[]): T => {
  if (!values.includes(o[key] as T)) throw new ValidationError(`${key} is not one of the allowed values`);
  return o[key] as T;
};
const idOf = (o: Obj, key: string): string => {
  const v = o[key];
  if (typeof v !== "string" || !ZONE_ID.test(v)) throw new ValidationError(`${key} is not valid`);
  return v;
};
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export function parseHeartbeat(body: unknown, now: number): DeviceHealth {
  const o = checkEnvelope(body, ["schema_version", "sent_at", "software", "hardware", "runtime", "uptime_s", "config_version", "queue", "load", "throughput_fps", "cameras", "modules"], "heartbeat");
  const queue = o.queue === undefined ? {} : isObj(o.queue) ? o.queue : null;
  if (!queue) throw new ValidationError("queue must be an object");
  onlyKeys(queue, ["depth", "oldest_s"], "queue");
  let load: DeviceHealth["load"];
  if (o.load !== undefined) {
    if (!isObj(o.load)) throw new ValidationError("load must be an object");
    onlyKeys(o.load, ["cpu_pct", "mem_pct", "gpu_pct", "temp_c", "disk_free_mb"], "load");
    load = clean({ cpuPct: optNum(o.load, "cpu_pct", 0, 100), memPct: optNum(o.load, "mem_pct", 0, 100), gpuPct: optNum(o.load, "gpu_pct", 0, 100), tempC: optNum(o.load, "temp_c", -40, 150), diskFreeMb: optNum(o.load, "disk_free_mb", 0, 1e9) });
  }
  return clean({
    software: optText(o, "software"),
    hardware: optText(o, "hardware", 120),
    runtime: optText(o, "runtime", 120),
    uptimeS: optNum(o, "uptime_s", 0, 1e9),
    configVersion: optNum(o, "config_version", 0, 1e9),
    queue: { depth: optNum(queue, "depth", 0, 1e9) ?? 0, oldestS: optNum(queue, "oldest_s", 0, 1e9) ?? 0 },
    load,
    throughputFps: optNum(o, "throughput_fps", 0, 1e5),
    cameras: list(o.cameras, "cameras", 256).map((c) => {
      onlyKeys(c, ["camera_id", "status", "fps", "frame_age_s", "latency_ms", "reconnects"], "camera");
      return clean({ id: idOf(c, "camera_id"), status: pick(c, "status", CAMERA_STATUS), fps: optNum(c, "fps", 0, 1000), frameAgeS: optNum(c, "frame_age_s", 0, 1e9), latencyMs: optNum(c, "latency_ms", 0, 1e9), reconnects: optNum(c, "reconnects", 0, 1e9) });
    }),
    modules: list(o.modules, "modules", 1024).map((m) => {
      onlyKeys(m, ["zone_id", "module", "status", "model", "model_version", "inference_ms"], "module");
      return clean({ zoneId: idOf(m, "zone_id"), module: idOf(m, "module"), status: pick(m, "status", ["running", "stopped", "failed", "no-model", "too-slow"] as const), model: optText(m, "model"), modelVersion: optText(m, "model_version"), inferenceMs: optNum(m, "inference_ms", 0, 1e6) });
    }),
    clockSkewMs: parseTime(o.sent_at)! - now,
  });
}
