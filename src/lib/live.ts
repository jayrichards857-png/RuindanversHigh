/**
 * What the school's devices last said about themselves. It is read fresh for
 * every request (src/server/live.ts) and never saved with the school's
 * records, so a heartbeat costs one small write instead of a new version of
 * the whole school.
 */
import { HEARTBEAT_LOST_MS, type CameraStatus, type ModuleHealth } from "./edge-contract";
import type { FacilityId, Reliability, SensorFeed } from "./types";

/** Times are school ms. Devices that were removed or are in test mode are not here. */
export interface DeviceFeed {
  id: string;
  name: string;
  kind: "counter" | "gateway";
  facilityIds: FacilityId[];
  createdAt: number;
  lastSeenAt: number | null;
  heartbeatAt: number | null;
  /** Seconds the oldest unsent message has been waiting on the device. */
  backlogS: number;
}

/** One drawn zone of a camera that counts for an area, and the last number it gave. Times are school ms. */
export interface AreaSource {
  zoneId: string;
  areaId: string;
  cameraId: string;
  cameraName: string;
  device: DeviceFeed;
  cameraStatus: CameraStatus;
  /** Missing: the gateway hasn't said anything about it yet. */
  moduleStatus?: ModuleHealth["status"];
  /** view: people in the picture. doors: in minus out today. flow: only says when someone last crossed. */
  kind: "view" | "doors" | "flow";
  occupancy: number;
  reliability: Reliability;
  at: number | null;
  /** The last time anyone was noticed. */
  seenAt: number | null;
  /** Over the area's limit since then. Only when crowding is switched on. */
  crowdedSince: number | null;
  /** The counting day "doors" belongs to. */
  day: string | null;
}

/** A camera somebody switched on, and how it is doing. */
export interface CameraFeed {
  id: string;
  name: string;
  device: DeviceFeed;
  status: CameraStatus;
  statusAt: number | null;
}

export interface LiveFeeds {
  devices: DeviceFeed[];
  areas: AreaSource[];
  cameras: CameraFeed[];
}

const BACKLOG_S = 60;

export const deviceFeed = (d: DeviceFeed, now: number): Exclude<SensorFeed, "none"> => {
  if (d.heartbeatAt === null) return "unknown";
  if (now - Math.max(d.heartbeatAt, d.lastSeenAt ?? 0) > HEARTBEAT_LOST_MS) return "offline";
  return d.backlogS > BACKLOG_S ? "catching-up" : "healthy";
};

/**
 * A bathroom can have several doors, each with its own counter. The count is
 * only as good as the worst of them.
 */
export function facilityFeed(live: LiveFeeds | undefined, id: FacilityId, now: number): SensorFeed {
  const mine = (live?.devices ?? []).filter((d) => d.kind === "counter" && d.facilityIds.includes(id) && (d.heartbeatAt !== null || d.lastSeenAt !== null));
  if (!mine.length) return "none";
  const feeds = mine.map((d) => deviceFeed(d, now));
  return (["offline", "catching-up", "unknown", "healthy"] as const).find((f) => feeds.includes(f))!;
}
