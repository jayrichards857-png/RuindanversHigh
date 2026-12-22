/**
 * How a school's devices, cameras and areas are doing right now, for
 * lib/live.ts. Read with each request instead of being saved with the
 * school's records.
 */
import { MODULES, type GatewayPlan, type ModuleId } from "@/lib/cameras";
import type { CameraStatus, ModuleHealth } from "@/lib/edge-contract";
import type { World } from "@/lib/engine";
import type { AreaSource, CameraFeed, DeviceFeed, LiveFeeds } from "@/lib/live";
import { countingDay } from "@/lib/schedule";
import type { Reliability, ScheduleSettings } from "@/lib/types";
import type { Tx } from "./db";

interface DeviceRow {
  id: string;
  name: string;
  kind: "counter" | "gateway";
  facility_ids: string[];
  created_at: number;
  last_seen_at: number | null;
  heartbeat_at: number | null;
  backlog_s: number | null;
  modules: ModuleHealth[] | null;
  plan: GatewayPlan | null;
}
interface CameraRow {
  id: string;
  name: string;
  status: CameraStatus;
  status_at: number | null;
}
export interface ReadingRow {
  zone_id: string;
  area_id: string;
  kind: "view" | "doors" | "flow";
  occupancy: number;
  reliability: Reliability;
  at: number;
  seen_at: number | null;
  crowded_since: number | null;
  count_day: string | null;
}
export interface LiveRow {
  devices: DeviceRow[] | null;
  cameras: CameraRow[] | null;
  readings: ReadingRow[] | null;
}

/** Everything in one value, so it can ride along with another query. $1 is the school. Devices in test mode are left out. */
export const LIVE_SQL = `json_build_object(
  'devices', (SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'kind', d.kind, 'facility_ids', d.facility_ids_json, 'created_at', d.created_at,
      'last_seen_at', d.last_seen_at, 'heartbeat_at', d.heartbeat_at, 'backlog_s', (d.health_json #>> '{queue,oldestS}')::float8, 'modules', d.health_json -> 'modules',
      'plan', (SELECT c.config_json FROM camera_configs c WHERE c.school_id = d.school_id AND c.device_id = d.id ORDER BY c.version DESC LIMIT 1)) ORDER BY d.created_at)
    FROM devices d WHERE d.school_id = $1 AND d.revoked_at IS NULL AND d.mode = 'live'),
  'cameras', (SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'status', c.status, 'status_at', c.status_at)) FROM cameras c WHERE c.school_id = $1 AND c.removed_at IS NULL AND c.view_ok_at IS NOT NULL),
  'readings', (SELECT json_agg(r) FROM area_readings r WHERE r.school_id = $1))`;

/** Which number a zone gives, from what it is used for. */
export const readingKind = (modules: ModuleId[]): ReadingRow["kind"] => (modules.some((m) => MODULES[m].needs === "area") ? "view" : modules.includes("doorway-count") ? "doors" : "flow");

/** Database times are real; everything in lib uses the school's clock. */
export function toLive(row: LiveRow, clockOffset: number, schedule: ScheduleSettings, schoolNow: number): LiveFeeds {
  const at = <T extends number | null>(ms: T) => (ms === null ? null : ms + clockOffset) as T;
  const today = countingDay(schedule, schoolNow).key;
  const cameraRows = new Map((row.cameras ?? []).map((c) => [c.id, c]));
  const readings = new Map((row.readings ?? []).map((r) => [r.zone_id, r]));
  const devices: DeviceFeed[] = [];
  const areas: AreaSource[] = [];
  const cameras: CameraFeed[] = [];
  for (const d of row.devices ?? []) {
    const device: DeviceFeed = { id: d.id, name: d.name, kind: d.kind, facilityIds: d.facility_ids, createdAt: at(d.created_at), lastSeenAt: at(d.last_seen_at), heartbeatAt: at(d.heartbeat_at), backlogS: d.backlog_s ?? 0 };
    devices.push(device);
    for (const c of d.plan?.cameras ?? []) {
      const cam = cameraRows.get(c.cameraId);
      if (!cam) continue;
      cameras.push({ id: cam.id, name: cam.name, device, status: cam.status, statusAt: at(cam.status_at) });
      for (const z of c.zones) {
        const kind = readingKind(z.modules);
        const found = readings.get(z.zoneId);
        // A number from before this zone was given to another area says nothing about the new one.
        const r = found && found.area_id === z.areaId && found.kind === kind ? found : undefined;
        const counts = r && (kind !== "doors" || r.count_day === today);
        const health = (d.modules ?? []).filter((m) => m.zoneId === z.zoneId);
        areas.push({
          zoneId: z.zoneId,
          areaId: z.areaId,
          cameraId: cam.id,
          cameraName: cam.name,
          device,
          cameraStatus: cam.status,
          moduleStatus: health.find((m) => m.status !== "running")?.status ?? health[0]?.status,
          kind,
          occupancy: counts ? r.occupancy : 0,
          reliability: r?.reliability ?? "medium",
          at: at(r?.at ?? null),
          seenAt: at(r?.seen_at ?? null),
          crowdedSince: z.modules.includes("crowd-density") ? at(r?.crowded_since ?? null) : null,
          day: r?.count_day ?? null,
        });
      }
    }
  }
  return { devices, areas, cameras };
}

export const withLive = (world: World, live: LiveFeeds | undefined): World => ({ ...world, sim: { ...world.sim, live } });

export const liveOf = (world: World, row: LiveRow, realNow = Date.now()): World => withLive(world, toLive(row, world.state.clockOffset, world.state.settings.schedule, realNow + world.state.clockOffset));

/** Adds the current status of everything that reports. Demo schools have no devices. */
export async function addLive(t: Tx, world: World): Promise<World> {
  if (world.sim.mode !== "hardware") return world;
  return liveOf(world, (await t.one<{ live: LiveRow }>(`SELECT ${LIVE_SQL} AS live`, [t.schoolId]))!.live);
}
