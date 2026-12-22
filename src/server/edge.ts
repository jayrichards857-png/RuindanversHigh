/**
 * What doorway sensors and gateways send in. Rules that hold for all of it:
 *
 *  - The school comes from the device's key, never from the message.
 *  - Unknown fields are refused, so nothing about a person can slip in.
 *  - Every event has an id. The same event twice changes nothing.
 *  - A device in test mode, or an event marked as a test, goes to its own
 *    table that nothing live reads.
 *  - Bathrooms belong to doorway sensors. A gateway can't report about one.
 */
import { isObj, num, oneOf, str, ValidationError } from "@/lib/commands";
import { ingestCount, noticedAt, type World } from "@/lib/engine";
import { MAX_AGE_MS, onlyKeys, parseBatch, parseHeartbeat, type EdgeEvent, type RejectCode, type Rejected } from "@/lib/edge-contract";
import type { GatewayPlan, ModuleId } from "@/lib/cameras";
import { countingDay } from "@/lib/schedule";
import type { FacilityId, Reliability, Settings } from "@/lib/types";
import { inSchool, type Db, type Tx } from "./db";
import { asDevice, type DeviceRow } from "./devices";
import { HttpError } from "./errors";
import { readingKind, type ReadingRow } from "./live";
import { log } from "./log";
import { insertRows } from "./repo";
import { tzOffsetMs, updateSchoolAsSystem } from "./schools";

const MIN = 60_000;
const FLOW_BUCKET_MS = 15 * MIN;

export interface Accepted {
  accepted: number;
  /** Already received before. Nothing changed. */
  duplicates: number;
  /** Not usable. Sending these again won't help. */
  rejected: Rejected[];
  test: number;
}

/** Remembers these event ids and says which are new. */
async function firstTime(t: Tx, device: DeviceRow, ids: string[], now: number): Promise<Set<string>> {
  const rows = await t.all<{ event_id: string }>("INSERT INTO device_events (school_id, device_id, event_id, received_at) SELECT $1, $2, unnest($3::text[]), $4 ON CONFLICT DO NOTHING RETURNING event_id", [t.schoolId, device.id, [...new Set(ids)], now]);
  return new Set(rows.map((r) => r.event_id));
}

interface Crossed {
  id: string;
  facilityId: FacilityId;
  direction: "entry" | "exit";
  /** Real ms. */
  at: number;
}

/** Counts crossings at bathroom doorways, and stores every one of them. */
async function countCrossings(t: Tx, device: DeviceRow, crossings: Crossed[], now: number) {
  if (!crossings.length) return;
  const rows: Record<string, unknown>[] = [];
  await updateSchoolAsSystem(t, (world: World) => {
    const facilities = { ...world.sim.facilities };
    for (const c of crossings) {
      const at = c.at + world.state.clockOffset;
      const before = facilities[c.facilityId];
      const id = `${device.id}:${c.id}`;
      const after = ingestCount(before, { id, direction: c.direction, at }, world.state.settings.facilityCapacity[c.facilityId] ?? 0, now + world.state.clockOffset);
      facilities[c.facilityId] = after;
      rows.push({ school_id: t.schoolId, id: `${id}@${at}`, facility_id: c.facilityId, at, direction: c.direction, occupancy_after: after === before ? null : after.occupancy, source: "hardware" });
    }
    return { ...world, sim: { ...world.sim, facilities } };
  });
  // saveWorld keeps the last few of a bathroom. All of them belong in the table.
  await insertRows(t, "occupancy_events", { school_id: "text", id: "text", facility_id: "text", at: "bigint", direction: "text", occupancy_after: "int", source: "text" }, rows, "ON CONFLICT (school_id, id) DO NOTHING");
}

const saveTest = (t: Tx, device: DeviceRow, now: number, events: { at: number; type: string; zoneId: string; data: unknown }[]) =>
  insertRows(
    t,
    "test_events",
    { school_id: "text", device_id: "text", received_at: "bigint", at: "bigint", type: "text", zone_id: "text", data_json: "jsonb" },
    events.map((e) => ({ school_id: t.schoolId, device_id: device.id, received_at: now, at: e.at, type: e.type, zone_id: e.zoneId, data_json: e.data })),
  );

const seen = (t: Tx, device: DeviceRow, now: number) => t.run("UPDATE devices SET last_seen_at = $3 WHERE school_id = $1 AND id = $2", [t.schoolId, device.id, now]);

/* ------------------------- The first, simpler address ------------------------- */

/**
 * POST /api/hardware/occupancy. For doorway sensors that already use it. A
 * sensor that sends the time of each crossing can safely send again: the same
 * doorway, direction and time is the same crossing.
 */
export async function ingestHardware(db: Db, bearer: string | null, body: unknown): Promise<{ accepted: number; duplicates: number; test: number }> {
  const { result } = await asDevice(db, bearer, "counter", async (t, device, now) => {
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    onlyKeys(body, ["facilityId", "events"], "message");
    const facilityId = str(body, "facilityId", { max: 80 }) as FacilityId;
    if (!device.facility_ids_json.includes(facilityId)) throw new HttpError(403, "This device is not approved for that facility.");
    if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 200) throw new ValidationError("events must be a list of 1 to 200 counts");
    const copies = new Map<string, number>();
    const events = body.events.map((e) => {
      if (!isObj(e)) throw new ValidationError("Each event must be an object");
      onlyKeys(e, ["direction", "at", "id", "test"], "event");
      const direction = oneOf(e, "direction", ["entry", "exit"] as const)!;
      const sent = num(e, "at", { optional: true });
      const at = sent ?? now;
      if (at > now + 15 * MIN || at < now - MAX_AGE_MS) throw new ValidationError("Event times must be from the last 24 hours (send ms since 1970, UTC)");
      if (e.id !== undefined && !(typeof e.id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(e.id))) throw new ValidationError("id must be 8 to 64 letters, numbers, - or _");
      if (e.test !== undefined && typeof e.test !== "boolean") throw new ValidationError("test must be true or false");
      let id = e.id as string | undefined;
      if (!id && sent !== undefined) {
        // Two people can cross in the same millisecond of one message. The second is a second crossing.
        const key = `${facilityId}.${direction}.${at}`;
        const n = (copies.get(key) ?? 0) + 1;
        copies.set(key, n);
        id = `${key}.${n}`;
      }
      return { id: id ?? `${now}.${crypto.randomUUID()}`, direction, at, test: e.test === true || device.mode === "test" };
    });
    events.sort((a, b) => a.at - b.at);
    const fresh = await firstTime(t, device, events.map((e) => e.id), now);
    const use = events.filter((e) => fresh.delete(e.id));
    await countCrossings(t, device, use.filter((e) => !e.test).map((e) => ({ ...e, facilityId })), now);
    await saveTest(t, device, now, use.filter((e) => e.test).map((e) => ({ at: e.at, type: "doorway.crossing", zoneId: facilityId, data: { direction: e.direction } })));
    await seen(t, device, now);
    return { accepted: use.filter((e) => !e.test).length, duplicates: events.length - use.length, test: use.filter((e) => e.test).length };
  });
  return result;
}

/* ------------------------------ Events, version 1.0 ------------------------------ */

const NEEDS: Partial<Record<EdgeEvent["data"]["type"], ModuleId[]>> = {
  "doorway.crossing": ["doorway-count"],
  "area.occupancy": ["area-occupancy", "crowd-density"],
  "flow.totals": ["movement-flow"],
};

interface ZoneUse {
  areaId: string;
  modules: ModuleId[];
}
interface GatewayScope {
  cameras: Set<string>;
  zones: Set<string>;
  /** What the newest plan switched on, by zone. */
  active: Map<string, ZoneUse>;
}

async function gatewayScope(t: Tx, device: DeviceRow): Promise<GatewayScope> {
  const rows = await t.all<{ id: string; ok: boolean; zones: string[] | null }>(
    "SELECT c.id, c.view_ok_at IS NOT NULL AS ok, (SELECT json_agg(z.id) FROM camera_zones z WHERE z.school_id = c.school_id AND z.camera_id = c.id AND z.removed_at IS NULL) AS zones FROM cameras c WHERE c.school_id = $1 AND c.device_id = $2 AND c.removed_at IS NULL",
    [t.schoolId, device.id],
  );
  const plan = (await t.one<{ config_json: GatewayPlan }>("SELECT config_json FROM camera_configs WHERE school_id = $1 AND device_id = $2 ORDER BY version DESC LIMIT 1", [t.schoolId, device.id]))?.config_json;
  const allowed = new Set(rows.filter((r) => r.ok).map((r) => r.id));
  const active = new Map<string, ZoneUse>();
  for (const c of plan?.cameras ?? []) if (allowed.has(c.cameraId)) for (const z of c.zones) active.set(z.zoneId, { areaId: z.areaId, modules: z.modules });
  return { cameras: new Set(rows.map((r) => r.id)), zones: new Set(rows.flatMap((r) => r.zones ?? [])), active };
}

/** Why this device may not send this event, or null. */
function refusal(device: DeviceRow, scope: GatewayScope | null, e: EdgeEvent, test: boolean): [RejectCode, string] | null {
  if (!scope) {
    if (e.data.type !== "doorway.crossing") return ["not_allowed_here", "A doorway sensor can only send doorway.crossing"];
    return device.facility_ids_json.includes(e.zoneId) ? null : ["unknown_zone", "This device is not approved for that doorway"];
  }
  if (e.data.type === "camera.status") return scope.cameras.has(e.zoneId) ? null : ["unknown_zone", "This gateway has no such camera"];
  if (!scope.zones.has(e.zoneId)) return ["unknown_zone", "This gateway has no such area or line"];
  if (test) return null;
  // Whatever a plan says: how often these are wrong hasn't been measured (lib/cameras.ts).
  if (e.data.type === "safety.signal") return ["module_not_active", "Safety signals are only accepted in test mode"];
  const on = scope.active.get(e.zoneId)?.modules ?? [];
  return NEEDS[e.data.type]!.some((m) => on.includes(m)) ? null : ["module_not_active", "Nobody switched this on for that area or line"];
}

/** POST /api/edge/events */
export async function ingestEvents(db: Db, bearer: string | null, body: unknown): Promise<Accepted & { server_time: string }> {
  const { result, schoolId } = await asDevice(db, bearer, null, async (t, device, now) => {
    const { events, rejected } = parseBatch(body, now);
    const scope = device.kind === "gateway" ? await gatewayScope(t, device) : null;
    const good: EdgeEvent[] = [];
    for (const e of events) {
      const no = refusal(device, scope, e, e.test || device.mode === "test");
      if (no) rejected.push({ event_id: e.id, code: no[0], message: no[1] });
      else good.push(e);
    }
    const fresh = await firstTime(t, device, good.map((e) => e.id), now);
    // delete() answers true once per id, so a copy inside the same message is a repeat too.
    const use = good.filter((e) => fresh.delete(e.id));
    const isTest = (e: EdgeEvent) => e.test || device.mode === "test";
    const live = use.filter((e) => !isTest(e));
    await saveTest(t, device, now, use.filter(isTest).map((e) => ({ at: e.at, type: e.data.type, zoneId: e.zoneId, data: { ...e.data, processing: e.processing } })));
    if (scope) await saveReadings(t, device, scope, live, now);
    else await countCrossings(t, device, live.flatMap((e) => (e.data.type === "doorway.crossing" ? [{ id: e.id, facilityId: e.zoneId, direction: e.data.direction, at: e.at }] : [])), now);
    await seen(t, device, now);
    return { accepted: live.length, duplicates: good.length - use.length, test: use.length - live.length, rejected, server_time: new Date(now).toISOString(), wake: Boolean(scope && live.length) };
  });
  const { wake, ...answer } = result;
  if (wake) await wakeSchool(db, schoolId);
  return answer;
}

interface Stored extends ReadingRow {
  device_id: string;
  source: string;
}

/** Turns a gateway's events into the newest number per zone, and into 15-minute totals. */
async function saveReadings(t: Tx, device: DeviceRow, scope: GatewayScope, events: EdgeEvent[], now: number) {
  for (const e of events) if (e.data.type === "camera.status") await setCameraStatus(t, device, e.zoneId, e.data.status, e.at);
  const zoned = events.filter((e) => e.data.type !== "camera.status");
  if (!zoned.length) return;
  const ids = [...new Set(zoned.map((e) => e.zoneId))].sort();
  const settings = (await t.one<{ settings_json: Settings }>("SELECT settings_json FROM school_settings WHERE school_id = $1", [t.schoolId]))!.settings_json;
  const offset = tzOffsetMs(settings.general.timezone || "UTC", now);
  const today = countingDay(settings.schedule, now + offset);
  const limits = new Map((await t.all<{ id: string; capacity: number | null }>("SELECT id, capacity FROM areas WHERE school_id = $1", [t.schoolId])).map((a) => [a.id, a.capacity]));
  const rows = new Map((await t.all<Stored>("SELECT * FROM area_readings WHERE school_id = $1 AND zone_id = ANY($2) ORDER BY zone_id FOR UPDATE", [t.schoolId, ids])).map((r) => [r.zone_id, r]));
  const flow = new Map<string, { zone_id: string; bucket: number; area_id: string; people_in: number; people_out: number }>();
  for (const e of zoned) {
    const use = scope.active.get(e.zoneId)!;
    const kind = readingKind(use.modules);
    const old = rows.get(e.zoneId);
    const same = old && old.area_id === use.areaId && old.kind === kind;
    const r: Stored = same ? { ...old } : { zone_id: e.zoneId, area_id: use.areaId, device_id: device.id, kind, occupancy: 0, reliability: "medium", source: "edge-gateway", at: 0, seen_at: null, crowded_since: null, count_day: null };
    const notice = () => void (r.seen_at = Math.max(r.seen_at ?? 0, noticedAt(e.at, now)));
    const d = e.data;
    if (d.type === "area.occupancy") {
      if (d.occupancy > 0) notice();
      if (e.at >= r.at) {
        const limit = limits.get(use.areaId);
        const over = Boolean(limit && d.occupancy >= limit);
        Object.assign(r, { occupancy: d.occupancy, reliability: d.reliability satisfies Reliability, crowded_since: over ? (r.crowded_since ?? e.at) : null });
      }
    } else if (d.type === "doorway.crossing") {
      notice();
      if (r.count_day !== today.key) Object.assign(r, { occupancy: 0, count_day: today.key });
      if (e.at + offset >= today.began) r.occupancy += d.direction === "entry" ? 1 : -1;
    } else if (d.type === "flow.totals") {
      if (d.in + d.out > 0) notice();
      const bucket = e.at - (e.at % FLOW_BUCKET_MS);
      const key = `${e.zoneId}|${bucket}`;
      const f = flow.get(key) ?? { zone_id: e.zoneId, bucket, area_id: use.areaId, people_in: 0, people_out: 0 };
      flow.set(key, { ...f, people_in: f.people_in + d.in, people_out: f.people_out + d.out });
    }
    r.at = Math.max(r.at, e.at);
    r.source = e.processing?.location ?? "edge-gateway";
    rows.set(e.zoneId, r);
  }
  await insertRows(
    t,
    "area_readings",
    { school_id: "text", zone_id: "text", area_id: "text", device_id: "text", kind: "text", occupancy: "int", reliability: "text", source: "text", at: "bigint", seen_at: "bigint", crowded_since: "bigint", count_day: "text" },
    ids.map((id) => ({ ...rows.get(id)!, school_id: t.schoolId })),
    `ON CONFLICT (school_id, zone_id) DO UPDATE SET area_id = excluded.area_id, device_id = excluded.device_id, kind = excluded.kind, occupancy = excluded.occupancy, reliability = excluded.reliability,
       source = excluded.source, at = excluded.at, seen_at = excluded.seen_at, crowded_since = excluded.crowded_since, count_day = excluded.count_day`,
  );
  await insertRows(
    t,
    "area_flow",
    { school_id: "text", zone_id: "text", bucket: "bigint", area_id: "text", people_in: "int", people_out: "int" },
    [...flow.values()].map((f) => ({ ...f, school_id: t.schoolId })),
    "ON CONFLICT (school_id, zone_id, bucket) DO UPDATE SET people_in = area_flow.people_in + excluded.people_in, people_out = area_flow.people_out + excluded.people_out",
  );
}

const setCameraStatus = (t: Tx, device: DeviceRow, cameraId: string, status: string, at: number) =>
  t.run("UPDATE cameras SET status = $4, status_at = CASE WHEN status = $4 THEN status_at ELSE $5 END WHERE school_id = $1 AND device_id = $2 AND id = $3 AND (status <> $4 OR status_at IS NULL) AND coalesce(status_at, 0) <= $5", [t.schoolId, device.id, cameraId, status, at]);

/* --------------------------------- Heartbeats --------------------------------- */

/** POST /api/edge/heartbeat. The answer tells the device whether its setup is still the newest. */
export async function heartbeat(db: Db, bearer: string | null, body: unknown) {
  const { result, schoolId } = await asDevice(db, bearer, null, async (t, device, now) => {
    const health = parseHeartbeat(body, now);
    for (const c of health.cameras) await setCameraStatus(t, device, c.id, c.status, now);
    await t.run("UPDATE devices SET heartbeat_at = $3, last_seen_at = $3, health_json = $4, config_applied = $5 WHERE school_id = $1 AND id = $2", [t.schoolId, device.id, now, JSON.stringify(health), health.configVersion ?? null]);
    const version = (await t.one<{ v: number | null }>("SELECT max(version) AS v FROM camera_configs WHERE school_id = $1 AND device_id = $2", [t.schoolId, device.id]))?.v ?? 0;
    return { server_time: new Date(now).toISOString(), mode: device.mode, config_version: version };
  });
  await wakeSchool(db, schoolId);
  return result;
}

const g = globalThis as unknown as { __realpassWoken?: Map<string, number> };
const woken = (g.__realpassWoken ??= new Map());
const WAKE_EVERY_MS = 30_000;

/**
 * Alerts are raised when a school is brought up to date, which open screens
 * normally cause. When nobody has one open, the devices do.
 */
async function wakeSchool(db: Db, schoolId: string) {
  const now = Date.now();
  if (now - (woken.get(schoolId) ?? 0) < WAKE_EVERY_MS) return;
  woken.set(schoolId, now);
  try {
    await inSchool(db, schoolId, (t) => updateSchoolAsSystem(t));
  } catch (e) {
    // The device's message is already saved. This must not make it send again.
    log.error("could not bring a school up to date after a device reported", e, { school: schoolId });
  }
}

