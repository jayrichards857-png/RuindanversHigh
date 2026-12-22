/**
 * Doorway sensors and gateways of real schools: who made them, their keys,
 * test mode and health.
 *
 *  - A counter is a non-imaging sensor at a bathroom doorway.
 *  - A gateway is the box at the school that looks after cameras in shared
 *    areas. It can never report anything about a bathroom (edge.ts).
 */
import { MODULES, testOnlyIn, type GatewayPlan } from "@/lib/cameras";
import { isObj, oneOf, str, ValidationError } from "@/lib/commands";
import { HEARTBEAT_LOST_MS, type DeviceHealth } from "@/lib/edge-contract";
import type { FacilityId } from "@/lib/types";
import { recordAccess } from "./access-log";
import { asAdmin, readAsAdmin, requireRealSchool } from "./accounts";
import { newId, newToken, sha256, type Session } from "./auth";
import { inSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { takeByAddress, takeForDevice } from "./limits";
import { getSchool } from "./repo";

const MIN = 60_000;
/** After a new key is made, the old one keeps working this long. */
export const OLD_KEY_MS = 24 * 60 * MIN;
/** Once the new key has been used, the old one is only needed for messages already on their way. */
const OLD_KEY_AFTER_USE_MS = 5 * MIN;
export const CODE_LASTS_MS = 60 * MIN;

export interface DeviceRow {
  id: string;
  name: string;
  kind: "counter" | "gateway";
  mode: "live" | "test";
  facility_ids_json: FacilityId[];
  token_hash: string;
  old_token_hash: string | null;
  old_token_until: number | null;
  revoked_at: number | null;
  created_at: number;
  last_seen_at: number | null;
  heartbeat_at: number | null;
  health_json: DeviceHealth | null;
  config_applied: number | null;
}
const COLUMNS = "id, name, kind, mode, facility_ids_json, token_hash, old_token_hash, old_token_until, revoked_at, created_at, last_seen_at, heartbeat_at, health_json, config_applied";

const KEY = /^rpd_[A-Za-z0-9_-]{20,100}$/;

/** Runs `fn` for the device that owns this key, inside its own school. The school always comes from the key. */
export async function asDevice<T>(db: Db, bearer: string | null, kind: DeviceRow["kind"] | null, fn: (t: Tx, device: DeviceRow, now: number) => Promise<T>): Promise<{ result: T; schoolId: string }> {
  const refused = new HttpError(401, "Missing or invalid device token.");
  if (!bearer || !KEY.test(bearer)) throw refused;
  const hash = sha256(bearer);
  const schoolId = (await db.one<{ id: string | null }>("SELECT school_by_token('device', $1) AS id", [hash]))?.id;
  if (!schoolId) throw refused;
  const result = await inSchool(db, schoolId, async (t) => {
    const now = Date.now();
    const d = await t.one<DeviceRow>(`SELECT ${COLUMNS} FROM devices WHERE school_id = $1 AND (token_hash = $2 OR (old_token_hash = $2 AND old_token_until > $3))`, [t.schoolId, hash, now]);
    if (!d || d.revoked_at) throw refused;
    await takeForDevice(t, d.id);
    const school = await getSchool(t, schoolId);
    if (!school || school.is_demo || school.sim_mode !== "hardware") throw new HttpError(403, "This school does not accept hardware counts.");
    if (kind && d.kind !== kind) throw new HttpError(403, kind === "gateway" ? "Only a gateway can do that." : "Only a doorway sensor can do that.");
    const out = await fn(t, d, now);
    // Last, so this row is always locked after the school, like everywhere else.
    const newKeyWorks = d.token_hash === hash && d.old_token_until !== null && d.old_token_until > now + OLD_KEY_AFTER_USE_MS;
    if (newKeyWorks) await t.run("UPDATE devices SET old_token_until = $3 WHERE school_id = $1 AND id = $2 AND token_hash = $4", [t.schoolId, d.id, now + OLD_KEY_AFTER_USE_MS, hash]);
    return out;
  });
  return { result, schoolId };
}

/* ----------------------------- For administrators ----------------------------- */

async function bathroomNames(t: Tx, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw new ValidationError("Choose at least one bathroom entrance");
  const found = await t.all<{ id: string; name: string }>("SELECT id, name FROM destinations WHERE school_id = $1 AND facility_id IS NOT NULL AND removed_at IS NULL AND id = ANY($2)", [t.schoolId, ids.map(String)]);
  if (found.length !== new Set(ids).size) throw new ValidationError("Unknown bathroom");
  return found.map((f) => f.name);
}

async function newCode(t: Tx, deviceId: string, now: number): Promise<{ code: string; codeExpiresAt: number }> {
  await t.run("DELETE FROM device_enrollments WHERE school_id = $1 AND device_id = $2", [t.schoolId, deviceId]);
  const code = `rpe_${newToken()}`;
  await t.run("INSERT INTO device_enrollments (id, school_id, device_id, code_hash, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)", [newId("enr"), t.schoolId, deviceId, sha256(code), now, now + CODE_LASTS_MS]);
  return { code, codeExpiresAt: now + CODE_LASTS_MS };
}

const newKey = () => `rpd_${newToken()}`;

/**
 * A counter gets its key right away, shown once. A gateway gets a sign-up
 * code instead, and always starts in test mode.
 */
export function createDevice(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, async (t) => {
    const school = await requireRealSchool(t);
    if (school.sim_mode !== "hardware") throw new HttpError(400, "This school does not accept hardware counts.");
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const kind = oneOf(body, "kind", ["counter", "gateway"] as const, true) ?? "counter";
    const name = str(body, "name", { max: 80, min: 2 })!;
    const now = Date.now();
    const id = newId("dev");
    const insert = (key: string, mode: string, facilityIds: string[]) =>
      t.run("INSERT INTO devices (id, school_id, name, token_hash, facility_ids_json, created_by, created_at, kind, mode) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [id, t.schoolId, name, sha256(key), toJson(facilityIds), session.userId, now, kind, mode]);
    if (kind === "gateway") {
      await insert(newKey(), "test", []); // a key nobody has: the gateway makes its own with the code
      const code = await newCode(t, id, now);
      await recordAccess(t, "device.created", { actor: session.userName, target: name, detail: "Gateway for cameras in shared areas. Starts in test mode." });
      return { id, name, kind, ...code };
    }
    const names = await bathroomNames(t, body.facilityIds);
    const facilityIds = body.facilityIds as FacilityId[];
    const mode = body.test === true ? "test" : "live";
    const token = newKey();
    await insert(token, mode, facilityIds);
    await recordAccess(t, "device.created", { actor: session.userName, target: name, detail: `Doorway counter for ${names.join(", ")}${mode === "test" ? ". Starts in test mode." : ""}` });
    return { id, token, name, kind, facilityIds };
  });
}

export function listDevices(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) => {
    const codes = new Set((await t.all<{ device_id: string }>("SELECT device_id FROM device_enrollments WHERE school_id = $1 AND used_at IS NULL AND expires_at > $2", [t.schoolId, Date.now()])).map((r) => r.device_id));
    return (await t.all<DeviceRow>(`SELECT ${COLUMNS} FROM devices WHERE school_id = $1 ORDER BY created_at DESC`, [t.schoolId])).map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      mode: r.mode,
      facilityIds: r.facility_ids_json,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      heartbeatAt: r.heartbeat_at,
      online: r.heartbeat_at === null ? null : Date.now() - Math.max(r.heartbeat_at, r.last_seen_at ?? 0) <= HEARTBEAT_LOST_MS,
      health: r.health_json,
      waitingForCode: codes.has(r.id),
      oldKeyUntil: r.old_token_until && r.old_token_until > Date.now() ? r.old_token_until : null,
      revoked: Boolean(r.revoked_at),
    }));
  });
}
export type DeviceInfo = Awaited<ReturnType<typeof listDevices>>[number];

const findDevice = async (t: Tx, id: string) => (await t.one<DeviceRow>(`SELECT ${COLUMNS} FROM devices WHERE school_id = $1 AND id = $2 AND revoked_at IS NULL`, [t.schoolId, id])) ?? Promise.reject(new HttpError(404, "Device not found."));

export async function revokeDevice(db: Db, session: Session, id: string) {
  await asAdmin(db, session, async (t) => {
    const d = await findDevice(t, id);
    await t.run("UPDATE devices SET revoked_at = $3, old_token_until = NULL, old_token_hash = NULL WHERE school_id = $1 AND id = $2", [t.schoolId, id, Date.now()]);
    await t.run("DELETE FROM device_enrollments WHERE school_id = $1 AND device_id = $2", [t.schoolId, id]);
    await recordAccess(t, "device.revoked", { actor: session.userName, target: d.name });
  });
}

/** A new key for a counter (the old one works for one more day), or a new sign-up code for a gateway. */
export function renewDevice(db: Db, session: Session, id: string) {
  return asAdmin(db, session, async (t) => {
    const d = await findDevice(t, id);
    const now = Date.now();
    if (d.kind === "gateway") {
      const code = await newCode(t, id, now);
      await recordAccess(t, "device.key", { actor: session.userName, target: d.name, detail: "New sign-up code" });
      return { id, name: d.name, kind: d.kind, ...code };
    }
    const token = newKey();
    await swapKey(t, d, token, now);
    await recordAccess(t, "device.key", { actor: session.userName, target: d.name, detail: "New key. The old one stops within 24 hours." });
    return { id, name: d.name, kind: d.kind, token, oldKeyUntil: now + OLD_KEY_MS };
  });
}

const swapKey = (t: Tx, d: DeviceRow, token: string, now: number) =>
  t.run("UPDATE devices SET old_token_hash = token_hash, old_token_until = $4, token_hash = $3 WHERE school_id = $1 AND id = $2", [t.schoolId, d.id, sha256(token), now + OLD_KEY_MS]);

/** In test mode nothing a device sends can reach a live count, an alert or an approval. */
export function setDeviceMode(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, async (t) => {
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const d = await findDevice(t, str(body, "id", { max: 80 })!);
    const mode = oneOf(body, "mode", ["live", "test"] as const)!;
    if (mode === d.mode) return { mode };
    const plan = (await t.one<{ config_json: GatewayPlan }>("SELECT config_json FROM camera_configs WHERE school_id = $1 AND device_id = $2 ORDER BY version DESC LIMIT 1", [t.schoolId, d.id]))?.config_json;
    const [unproven] = mode === "live" && plan ? testOnlyIn(plan) : [];
    if (unproven) throw new HttpError(409, `Switch off “${MODULES[unproven].name}” first (Cameras). ${MODULES[unproven].testOnly}`);
    await t.run("UPDATE devices SET mode = $3 WHERE school_id = $1 AND id = $2", [t.schoolId, d.id, mode]);
    await recordAccess(t, "device.mode", { actor: session.userName, target: d.name, detail: mode === "live" ? "Now live: its counts are used" : "Test mode: its counts are not used" });
    return { mode };
  });
}

/** The last things a device sent in test mode, for the person setting it up. */
export function testEvents(db: Db, session: Session, query: URLSearchParams) {
  const deviceId = str({ id: query.get("id") }, "id", { max: 80, pattern: /^[A-Za-z0-9_-]+$/ })!;
  return readAsAdmin(db, session, (t) =>
    t.all<{ id: number; receivedAt: number; at: number; type: string; zoneId: string; data: unknown }>(
      'SELECT id, received_at AS "receivedAt", at, type, zone_id AS "zoneId", data_json AS data FROM test_events WHERE school_id = $1 AND device_id = $2 ORDER BY id DESC LIMIT 50',
      [t.schoolId, deviceId],
    ),
  );
}

/* ------------------------------- For gateways ------------------------------- */

/** Swaps a sign-up code for a key, once. Nobody but the gateway ever has that key. */
export async function enrollDevice(db: Db, body: unknown, address: string) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const code = str(body, "code", { max: 100, pattern: /^rpe_[A-Za-z0-9_-]{20,90}$/ })!;
  const refused = new HttpError(401, "This sign-up code is not valid any more. Make a new one in RealPass.");
  const schoolId = (await db.one<{ id: string | null }>("SELECT school_by_token('enrollment', $1) AS id", [sha256(code)]))?.id;
  if (!schoolId) {
    await takeByAddress(db, "enroll", address, "Too many wrong codes.");
    throw refused;
  }
  return inSchool(db, schoolId, async (t) => {
    const now = Date.now();
    const e = await t.one<{ device_id: string }>("UPDATE device_enrollments SET used_at = $3 WHERE school_id = $1 AND code_hash = $2 AND used_at IS NULL AND expires_at > $3 RETURNING device_id", [t.schoolId, sha256(code), now]);
    if (!e) throw refused;
    const d = await findDevice(t, e.device_id);
    const token = newKey();
    await swapKey(t, d, token, now);
    // A new box took over: the old one may not go on beside it.
    await t.run("UPDATE devices SET old_token_until = NULL, old_token_hash = NULL WHERE school_id = $1 AND id = $2", [t.schoolId, d.id]);
    await recordAccess(t, "device.connected", { actor: d.name, target: d.name, detail: "Signed up with its code", address });
    return { device_id: d.id, device_name: d.name, key: token };
  });
}

/** A gateway asks for a fresh key by itself. The old one works until the new one is used. */
export async function rotateKey(db: Db, bearer: string | null) {
  const { result } = await asDevice(db, bearer, "gateway", async (t, d, now) => {
    const token = newKey();
    await swapKey(t, d, token, now);
    await recordAccess(t, "device.key", { actor: d.name, target: d.name, detail: "Changed its own key" });
    return { key: token };
  });
  return result;
}
