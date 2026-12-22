/**
 * The cameras each gateway looks after, and what an administrator switched on.
 *
 * RealPass never learns a camera's address, user name or password. Those stay
 * on the gateway. A gateway that tries to send one is refused.
 */
import { MODULES, MODULE_IDS, EMPTY_PLAN, planProblems, type CameraDetails, type CameraRecord, type CameraZone, type GatewayAbility, type GatewayPlan, type ModuleId } from "@/lib/cameras";
import { soundsPrivate } from "@/lib/building";
import { bool, isObj, num, oneOf, str, ValidationError } from "@/lib/commands";
import { SCHEMA_VERSION, onlyKeys, type CameraStatus } from "@/lib/edge-contract";
import { recordAccess } from "./access-log";
import { asAdmin, readAsAdmin, requireRealSchool } from "./accounts";
import { newId, sha256, type Session } from "./auth";
import { toJson, type Db, type Tx } from "./db";
import { asDevice, type DeviceRow } from "./devices";
import { HttpError } from "./errors";
import { insertRows, loadDirectory } from "./repo";

type Obj = Record<string, unknown>;
const KEY = /^[A-Za-z0-9_-]{1,60}$/;

/** Text about a camera. Anything that looks like an address or a sign-in is refused, not cleaned up. */
function plain(o: Obj, key: string, max: number, optional = true): string | undefined {
  const v = str(o, key, { max, optional });
  if (v && (/:\/\/|@|\\/.test(v) || /\b\d{1,3}(\.\d{1,3}){3}\b/.test(v) || /pass(word|wd)?\s*[=:]/i.test(v))) throw new ValidationError(`${key} must not contain an address or a password. Those stay on the gateway.`);
  return v;
}
const words = (o: Obj, key: string, max = 20): string[] | undefined => {
  const v = o[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > max) throw new ValidationError(`${key} must be a list of up to ${max}`);
  return v.map((x) => (typeof x === "string" && /^[A-Za-z0-9 _.-]{1,60}$/.test(x) ? x : bad(`${key} is not valid`)));
};
const bad = (m: string): never => {
  throw new ValidationError(m);
};
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const objects = (v: unknown, name: string, max: number): Obj[] => (Array.isArray(v) && v.length <= max && v.every(isObj) ? (v as Obj[]) : bad(`${name} must be a list of up to ${max} objects`));

/* ------------------------------- From the gateway ------------------------------- */

interface FoundZone extends Omit<CameraZone, "id"> {
  key: string;
}
interface FoundCamera {
  key: string;
  name: string;
  source: CameraRecord["source"];
  details: CameraDetails;
  zones: FoundZone[];
}

function parseCamera(c: Obj): FoundCamera {
  onlyKeys(c, ["key", "name", "source", "details", "zones"], "camera");
  const d = c.details === undefined ? {} : isObj(c.details) ? c.details : bad("details must be an object");
  onlyKeys(d, ["manufacturer", "model", "firmware", "protocols", "analytics", "width", "height", "fps", "codec"], "details");
  const zones = objects(c.zones ?? [], "zones", 16).map((z): FoundZone => {
    onlyKeys(z, ["key", "name", "shape", "run_on", "points"], "zone");
    const shape = oneOf(z, "shape", ["area", "line"] as const)!;
    const runOn = oneOf(z, "run_on", ["gateway", "camera"] as const, true) ?? "gateway";
    const points = Array.isArray(z.points) ? z.points : bad("points must be a list");
    const okPoint = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && n >= 0 && n <= 1);
    if (!points.every(okPoint)) bad("points must be pairs of numbers from 0 to 1");
    // What a camera works out by itself is drawn in the camera, not here.
    const need = runOn === "camera" ? points.length === 0 : shape === "line" ? points.length === 2 : points.length >= 3 && points.length <= 20;
    if (!need) bad(shape === "line" ? "a line needs two points" : "an area needs 3 to 20 points");
    return { key: str(z, "key", { max: 60, pattern: KEY })!, name: plain(z, "name", 60, false)!, shape, runOn, points: points as [number, number][] };
  });
  return {
    key: str(c, "key", { max: 60, pattern: KEY })!,
    name: plain(c, "name", 60, false)!,
    source: oneOf(c, "source", ["onvif", "rtsp", "dvr", "encoder", "synthetic"] as const)!,
    details: clean({
      manufacturer: plain(d, "manufacturer", 60),
      model: plain(d, "model", 60),
      firmware: str(d, "firmware", { max: 60, optional: true, pattern: /^[A-Za-z0-9 _.:/+-]+$/ }),
      protocols: words(d, "protocols"),
      analytics: words(d, "analytics"),
      width: num(d, "width", { min: 1, max: 20000, int: true, optional: true }),
      height: num(d, "height", { min: 1, max: 20000, int: true, optional: true }),
      fps: num(d, "fps", { min: 0, max: 240, optional: true }),
      codec: plain(d, "codec", 20),
    }),
    zones,
  };
}

function parseAbility(v: unknown): GatewayAbility {
  if (!isObj(v)) return bad("ability must be an object");
  onlyKeys(v, ["runtimes", "models"], "ability");
  return {
    runtimes: words(v, "runtimes") ?? [],
    models: objects(v.models ?? [], "models", 20).map((m) => {
      onlyKeys(m, ["name", "version", "ready", "problem"], "model");
      return clean({ name: plain(m, "name", 60, false)!, version: plain(m, "version", 40, false)!, ready: bool(m, "ready", false)!, problem: plain(m, "problem", 200) });
    }),
  };
}

/**
 * POST /api/edge/inventory: the gateway's full list of cameras, what is drawn
 * on each, and what it can run. Being on the list switches nothing on.
 */
export async function saveInventory(db: Db, bearer: string | null, body: unknown) {
  const { result } = await asDevice(db, bearer, "gateway", async (t, device, now) => {
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    onlyKeys(body, ["schema_version", "sent_at", "ability", "cameras"], "inventory");
    if (body.schema_version !== SCHEMA_VERSION) throw new ValidationError(`schema_version must be "${SCHEMA_VERSION}"`);
    const ability = parseAbility(body.ability);
    const cameras = objects(body.cameras, "cameras", 256).map(parseCamera);
    if (new Set(cameras.map((c) => c.key)).size !== cameras.length) bad("Two cameras have the same key");
    const known = new Map((await t.all<{ id: string; key: string; removed_at: number | null }>("SELECT id, key, removed_at FROM cameras WHERE school_id = $1 AND device_id = $2", [t.schoolId, device.id])).map((c) => [c.key, c]));
    const out: { key: string; camera_id: string; zones: { key: string; zone_id: string }[] }[] = [];
    const found: string[] = [];
    for (const c of cameras) {
      const old = known.get(c.key);
      const id = old?.id ?? newId("cam");
      // One that comes back after it was gone has to be confirmed again.
      await t.run(
        `INSERT INTO cameras (school_id, id, device_id, key, name, source, details_json, registered_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (school_id, id) DO UPDATE SET name = excluded.name, source = excluded.source, details_json = excluded.details_json, removed_at = NULL,
           view_ok_by = CASE WHEN cameras.removed_at IS NULL AND cameras.source = excluded.source THEN cameras.view_ok_by END, view_ok_at = CASE WHEN cameras.removed_at IS NULL AND cameras.source = excluded.source THEN cameras.view_ok_at END`,
        [t.schoolId, id, device.id, c.key, c.name, c.source, toJson(c.details), now],
      );
      if (!old || old.removed_at) found.push(c.name);
      const zones = c.zones.map((z) => ({ ...z, id: `zn_${sha256(`${id}|${z.key}`).slice(0, 20)}` }));
      if (new Set(zones.map((z) => z.id)).size !== zones.length) bad("Two zones of one camera have the same key");
      await insertRows(
        t,
        "camera_zones",
        { school_id: "text", id: "text", camera_id: "text", key: "text", name: "text", shape: "text", run_on: "text", points_json: "jsonb" },
        zones.map((z) => ({ school_id: t.schoolId, id: z.id, camera_id: id, key: z.key, name: z.name, shape: z.shape, run_on: z.runOn, points_json: z.points })),
        "ON CONFLICT (school_id, id) DO UPDATE SET name = excluded.name, shape = excluded.shape, run_on = excluded.run_on, points_json = excluded.points_json, removed_at = NULL",
      );
      await t.run("UPDATE camera_zones SET removed_at = $3 WHERE school_id = $1 AND camera_id = $2 AND removed_at IS NULL AND NOT (id = ANY($4))", [t.schoolId, id, now, zones.map((z) => z.id)]);
      out.push({ key: c.key, camera_id: id, zones: zones.map((z) => ({ key: z.key, zone_id: z.id })) });
    }
    await t.run("UPDATE cameras SET removed_at = $3, status = 'offline' WHERE school_id = $1 AND device_id = $2 AND removed_at IS NULL AND NOT (id = ANY($4))", [t.schoolId, device.id, now, out.map((c) => c.camera_id)]);
    await t.run("UPDATE devices SET ability_json = $3, last_seen_at = $4 WHERE school_id = $1 AND id = $2", [t.schoolId, device.id, toJson(ability), now]);
    if (found.length) await recordAccess(t, "cameras.found", { actor: device.name, target: device.name, detail: found.join(", ").slice(0, 400) });
    return { cameras: out };
  });
  return result;
}

/**
 * GET /api/edge/config: exactly what the gateway must do. Only cameras whose
 * view was confirmed are in it, whatever the saved version says.
 */
export async function gatewayConfig(db: Db, bearer: string | null) {
  const { result } = await asDevice(db, bearer, "gateway", async (t, device) => {
    const row = await latest(t, device.id);
    const cameras = new Map((await cameraRecords(t, device.id)).map((c) => [c.id, c]));
    const areas = new Map((await t.all<{ id: string; capacity: number | null }>("SELECT id, capacity FROM areas WHERE school_id = $1 AND removed_at IS NULL", [t.schoolId])).map((a) => [a.id, a]));
    return {
      schema_version: SCHEMA_VERSION,
      config_version: row?.version ?? 0,
      mode: device.mode,
      cameras: (row?.config_json ?? EMPTY_PLAN).cameras.flatMap((c) => {
        const cam = cameras.get(c.cameraId);
        if (!cam?.viewOk) return [];
        return [
          {
            camera_id: cam.id,
            key: cam.key,
            modules: c.modules,
            zones: c.zones.flatMap((z) => {
              const zone = cam.zones.find((x) => x.id === z.zoneId);
              return zone && areas.has(z.areaId) ? [clean({ zone_id: zone.id, key: zone.key, shape: zone.shape, run_on: zone.runOn, points: zone.points, modules: z.modules, fps: z.fps, min_confidence: z.minConfidence })] : [];
            }),
          },
        ];
      }),
    };
  });
  return result;
}

/* ------------------------------ For administrators ------------------------------ */

const latest = (t: Tx, deviceId: string) => t.one<{ version: number; config_json: GatewayPlan }>("SELECT version, config_json FROM camera_configs WHERE school_id = $1 AND device_id = $2 ORDER BY version DESC LIMIT 1", [t.schoolId, deviceId]);

async function cameraRecords(t: Tx, deviceId: string): Promise<CameraRecord[]> {
  const zones = await t.all<{ camera_id: string; id: string; key: string; name: string; shape: CameraZone["shape"]; run_on: CameraZone["runOn"]; points_json: CameraZone["points"] }>(
    "SELECT z.camera_id, z.id, z.key, z.name, z.shape, z.run_on, z.points_json FROM camera_zones z JOIN cameras c ON c.school_id = z.school_id AND c.id = z.camera_id WHERE z.school_id = $1 AND c.device_id = $2 AND z.removed_at IS NULL ORDER BY z.name",
    [t.schoolId, deviceId],
  );
  return (
    await t.all<{ id: string; device_id: string; key: string; name: string; source: CameraRecord["source"]; details_json: CameraDetails; view_ok_by: string | null; view_ok_at: number | null; status: CameraStatus; status_at: number | null }>(
      "SELECT id, device_id, key, name, source, details_json, view_ok_by, view_ok_at, status, status_at FROM cameras WHERE school_id = $1 AND device_id = $2 AND removed_at IS NULL ORDER BY name",
      [t.schoolId, deviceId],
    )
  ).map((c): CameraRecord => ({
    id: c.id,
    deviceId: c.device_id,
    key: c.key,
    name: c.name,
    source: c.source,
    details: c.details_json,
    viewOk: c.view_ok_at ? { by: c.view_ok_by ?? "", at: c.view_ok_at } : null,
    status: c.status,
    statusAt: c.status_at,
    zones: zones.filter((z) => z.camera_id === c.id).map((z) => ({ id: z.id, key: z.key, name: z.name, shape: z.shape, runOn: z.run_on, points: z.points_json })),
  }));
}

/** Everything the camera screen shows. Never an address, a user name or a password: RealPass doesn't have them. */
export function listCameras(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) => {
    const gateways = await t.all<Pick<DeviceRow, "id" | "name" | "mode" | "config_applied" | "health_json" | "heartbeat_at"> & { ability_json: GatewayAbility | null }>(
      "SELECT id, name, mode, config_applied, health_json, heartbeat_at, ability_json FROM devices WHERE school_id = $1 AND kind = 'gateway' AND revoked_at IS NULL ORDER BY created_at",
      [t.schoolId],
    );
    const flowFrom = Date.now() - 24 * 60 * 60_000;
    const flow = await t.all<{ zone_id: string; bucket: number; people_in: number; people_out: number }>("SELECT zone_id, bucket, people_in, people_out FROM area_flow WHERE school_id = $1 AND bucket >= $2 ORDER BY bucket", [t.schoolId, flowFrom]);
    return {
      gateways: await Promise.all(
        gateways.map(async (d) => {
          const versions = await t.all<{ version: number; config_json: GatewayPlan; created_by: string; created_at: number; note: string | null }>("SELECT version, config_json, created_by, created_at, note FROM camera_configs WHERE school_id = $1 AND device_id = $2 ORDER BY version DESC LIMIT 20", [t.schoolId, d.id]);
          return {
            id: d.id,
            name: d.name,
            mode: d.mode,
            heartbeatAt: d.heartbeat_at,
            health: d.health_json,
            ability: d.ability_json,
            applied: d.config_applied,
            version: versions[0]?.version ?? 0,
            plan: versions[0]?.config_json ?? EMPTY_PLAN,
            versions: versions.map((v) => ({ version: v.version, by: v.created_by, at: v.created_at, note: v.note, cameras: v.config_json.cameras.length })),
            cameras: await cameraRecords(t, d.id),
          };
        }),
      ),
      flow: flow.map((f) => ({ zoneId: f.zone_id, at: f.bucket, in: f.people_in, out: f.people_out })),
    };
  });
}
export type CameraScreen = Awaited<ReturnType<typeof listCameras>>;
export type GatewayInfo = CameraScreen["gateways"][number];

function parsePlan(v: unknown): GatewayPlan {
  if (!isObj(v)) return bad("plan must be an object");
  onlyKeys(v, ["cameras"], "plan");
  const modules = (o: Obj): ModuleId[] => {
    if (!Array.isArray(o.modules) || o.modules.length > MODULE_IDS.length) return bad("modules must be a list");
    return [...new Set(o.modules.map((m) => (MODULE_IDS.includes(m as ModuleId) ? (m as ModuleId) : bad("Unknown camera use"))))];
  };
  const id = (o: Obj, k: string) => str(o, k, { max: 80, pattern: /^[A-Za-z0-9_.:-]{1,80}$/ })!;
  return {
    cameras: objects(v.cameras, "cameras", 256).map((c) => {
      onlyKeys(c, ["cameraId", "modules", "zones"], "camera");
      return {
        cameraId: id(c, "cameraId"),
        modules: modules(c),
        zones: objects(c.zones, "zones", 16).map((z) => {
          onlyKeys(z, ["zoneId", "areaId", "modules", "fps", "minConfidence"], "zone");
          return clean({ zoneId: id(z, "zoneId"), areaId: id(z, "areaId"), modules: modules(z), fps: num(z, "fps", { min: 0.5, max: 30, optional: true }), minConfidence: num(z, "minConfidence", { min: 0.1, max: 0.95, optional: true }) });
        }),
      };
    }),
  };
}

type Gateway = Pick<DeviceRow, "id" | "name" | "mode"> & { ability_json: GatewayAbility | null };

const findGateway = async (t: Tx, id: string) =>
  (await t.one<Gateway>("SELECT id, name, mode, ability_json FROM devices WHERE school_id = $1 AND id = $2 AND kind = 'gateway' AND revoked_at IS NULL", [t.schoolId, id])) ?? Promise.reject(new HttpError(404, "Gateway not found."));

/** Checks a plan and makes it the newest version. The gateway picks it up with its next heartbeat. */
async function activate(t: Tx, gateway: Gateway, plan: GatewayPlan, by: string, note: string | undefined) {
  const { areas } = await loadDirectory(t, await requireRealSchool(t));
  const problems = planProblems(plan, await cameraRecords(t, gateway.id), gateway.ability_json, areas, gateway.mode);
  if (problems.length) throw new HttpError(409, `This can't be switched on yet. ${problems.slice(0, 5).join(" ")}`);
  const version = ((await latest(t, gateway.id))?.version ?? 0) + 1;
  await t.run("INSERT INTO camera_configs (school_id, device_id, version, config_json, created_by, created_at, note) VALUES ($1, $2, $3, $4, $5, $6, $7)", [t.schoolId, gateway.id, version, toJson(plan), by, Date.now(), note ?? null]);
  const uses = plan.cameras.reduce((n, c) => n + c.modules.length + c.zones.reduce((a, z) => a + z.modules.length, 0), 0);
  const names = [...new Set(plan.cameras.flatMap((c) => [...c.modules, ...c.zones.flatMap((z) => z.modules)]))].map((m) => MODULES[m].name);
  await recordAccess(t, "cameras.changed", { actor: by, target: gateway.name, detail: `Version ${version}${note ? ` (${note})` : ""}: ${plan.cameras.length} cameras, ${uses} uses${names.length ? ` (${names.join(", ")})` : ""}` });
  return { version };
}

/** POST /api/cameras. One of: confirm a camera's view, save a setup, go back to an earlier one. */
export function changeCameras(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, async (t) => {
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const op = oneOf(body, "op", ["confirm-view", "save", "go-back"] as const)!;
    if (op === "confirm-view") return confirmView(t, session, str(body, "cameraId", { max: 80 })!, bool(body, "nothingPrivateInView", false)!);
    const gateway = await findGateway(t, str(body, "deviceId", { max: 80 })!);
    if (op === "save") return activate(t, gateway, parsePlan(body.plan), session.userName, str(body, "note", { max: 200, optional: true }));
    const version = num(body, "version", { min: 1, int: true })!;
    const old = await t.one<{ config_json: GatewayPlan }>("SELECT config_json FROM camera_configs WHERE school_id = $1 AND device_id = $2 AND version = $3", [t.schoolId, gateway.id, version]);
    if (!old) throw new HttpError(404, "That version doesn't exist.");
    return activate(t, gateway, old.config_json, session.userName, `Back to version ${version}`);
  });
}

/** A named administrator looked at what the camera shows. Taking it back stops the camera at once. */
async function confirmView(t: Tx, session: Session, cameraId: string, ok: boolean) {
  const cam = await t.one<{ name: string; device_id: string }>("SELECT name, device_id FROM cameras WHERE school_id = $1 AND id = $2 AND removed_at IS NULL", [t.schoolId, cameraId]);
  if (!cam) throw new HttpError(404, "Camera not found.");
  if (ok && soundsPrivate(cam.name)) throw new HttpError(409, "This camera's name points at a private place. Cameras can't watch bathrooms, their entrances or changing areas.");
  await t.run("UPDATE cameras SET view_ok_by = $3, view_ok_at = $4 WHERE school_id = $1 AND id = $2", [t.schoolId, cameraId, ok ? session.userName : null, ok ? Date.now() : null]);
  await recordAccess(t, "cameras.confirmed", { actor: session.userName, target: cam.name, detail: ok ? "Confirmed: no bathroom, bathroom entrance or changing area is in view" : "Taken back. The camera is not used any more." });
  const now = await latest(t, cam.device_id);
  if (!ok && now?.config_json.cameras.some((c) => c.cameraId === cameraId)) {
    // A new version, so the gateway notices with its next heartbeat. Events are refused from now on either way.
    await activate(t, await findGateway(t, cam.device_id), { cameras: now.config_json.cameras.filter((c) => c.cameraId !== cameraId) }, session.userName, `${cam.name} stopped`);
  }
  return { ok: true };
}
