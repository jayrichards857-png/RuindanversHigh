/**
 * What a camera may be used for, and what a gateway is told to do. A person
 * chooses each use for each camera. Nothing is switched on because a camera
 * was found or because it could do something.
 */
import { AREAS } from "./school";
import { soundsPrivate, type Area } from "./building";
import type { CameraStatus } from "./edge-contract";

export type ModuleId = "camera-health" | "obstruction" | "area-occupancy" | "crowd-density" | "doorway-count" | "movement-flow" | "safety-events";

export interface ModuleInfo {
  name: string;
  what: string;
  /** Drawn on the camera's picture during setup. "camera" needs nothing drawn. */
  needs: "camera" | "area" | "line";
  /** Needs a model that finds people. */
  model: boolean;
  /** Why it can only run in test mode, where nothing it says reaches a screen or an alert. */
  testOnly?: string;
}

export const MODULES: Record<ModuleId, ModuleInfo> = {
  "camera-health": { name: "Camera health", what: "Says when a camera stops sending, or sends too slowly.", needs: "camera", model: false },
  obstruction: { name: "Blocked or moved camera", what: "Says when a camera looks covered, dark, frozen or turned away.", needs: "camera", model: false },
  "area-occupancy": { name: "People in an area", what: "How many people are in the drawn area right now.", needs: "area", model: true },
  "crowd-density": { name: "Crowding", what: "Tells administrators when an area stays over the limit you set for it.", needs: "area", model: true },
  "doorway-count": { name: "Doorway count", what: "Counts people in and out across a drawn line, for rooms such as the library.", needs: "line", model: true },
  "movement-flow": { name: "Movement flow", what: "How many people cross a drawn line each way, per 15 minutes.", needs: "line", model: true },
  "safety-events": {
    name: "Unusual safety events",
    what: "Would ask staff to take a look when a crowd forms suddenly, someone may have fallen, or someone is in a closed area.",
    needs: "area",
    model: true,
    testOnly: "Only in test mode. Nobody has measured yet how often it is wrong, so it can't be used for a live school.",
  },
};
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];

export interface ZonePlan {
  zoneId: string;
  areaId: string;
  modules: ModuleId[];
  /** Pictures looked at per second. */
  fps?: number;
  /** How sure the model must be, 0 to 1. */
  minConfidence?: number;
}
export interface CameraPlan {
  cameraId: string;
  modules: ModuleId[];
  zones: ZonePlan[];
}
/** One version of what a gateway must do. */
export interface GatewayPlan {
  cameras: CameraPlan[];
}

export interface CameraDetails {
  manufacturer?: string;
  model?: string;
  firmware?: string;
  protocols?: string[];
  /** What the camera says it can work out by itself. Never switched on by RealPass. */
  analytics?: string[];
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
}

export interface CameraZone {
  id: string;
  key: string;
  name: string;
  shape: "area" | "line";
  /** Who works out the numbers: the gateway, or the camera itself. */
  runOn: "gateway" | "camera";
  /** Corners, or the two ends of a line. Fractions of the picture, 0 to 1. */
  points: [number, number][];
}

export interface CameraRecord {
  id: string;
  deviceId: string;
  key: string;
  name: string;
  source: "onvif" | "rtsp" | "dvr" | "encoder" | "synthetic";
  details: CameraDetails;
  viewOk: { by: string; at: number } | null;
  status: CameraStatus;
  statusAt: number | null;
  zones: CameraZone[];
}

/** What a gateway says it can run. */
export interface GatewayAbility {
  /** For example "cpu", "cuda", "tensorrt", "openvino". */
  runtimes: string[];
  models: { name: string; version: string; ready: boolean; problem?: string }[];
}

/** Uses in this plan that can't be used in a live school. */
export const testOnlyIn = (plan: GatewayPlan): ModuleId[] => [...new Set(plan.cameras.flatMap((c) => c.zones.flatMap((z) => z.modules)))].filter((m) => MODULES[m].testOnly);

export const EMPTY_PLAN: GatewayPlan = { cameras: [] };

const problem = (where: string, what: string) => `${where}: ${what}`;

/** Everything that stops a plan from being switched on, in plain words. Empty = fine. */
export function planProblems(plan: GatewayPlan, cameras: CameraRecord[], ability: GatewayAbility | null, areas: Area[] = AREAS, mode: "live" | "test" = "live"): string[] {
  const out: string[] = [];
  const ready = ability?.models.some((m) => m.ready) ?? false;
  const seen = new Set<string>();
  const doors = new Map<string, string>();
  for (const c of plan.cameras) {
    const cam = cameras.find((x) => x.id === c.cameraId);
    if (!cam) {
      out.push("A camera in this setup is no longer connected to the gateway.");
      continue;
    }
    if (seen.has(cam.id)) out.push(problem(cam.name, "is listed twice."));
    seen.add(cam.id);
    if (!cam.viewOk) out.push(problem(cam.name, "someone must first confirm that no bathroom, bathroom entrance or changing area is in view."));
    if (soundsPrivate(cam.name)) out.push(problem(cam.name, "the name points at a private place. Cameras can't watch bathrooms, their entrances or changing areas."));
    for (const m of c.modules) if (MODULES[m].needs !== "camera") out.push(problem(cam.name, `${MODULES[m].name} needs a drawn ${MODULES[m].needs}.`));
    const zones = new Set<string>();
    for (const z of c.zones) {
      const zone = cam.zones.find((x) => x.id === z.zoneId);
      if (!zone) {
        out.push(problem(cam.name, "a drawn area or line in this setup no longer exists."));
        continue;
      }
      const where = `${cam.name}, ${zone.name}`;
      if (zones.has(zone.id)) out.push(problem(where, "is listed twice."));
      zones.add(zone.id);
      const area = areas.find((a) => a.id === z.areaId);
      if (!area) out.push(problem(where, "choose which area of the building it shows."));
      if (soundsPrivate(zone.name) || (area && soundsPrivate(area.name))) out.push(problem(where, "the name points at a private place. Cameras can't watch bathrooms, their entrances or changing areas."));
      if (!z.modules.length) out.push(problem(where, "choose at least one use."));
      for (const m of z.modules) {
        const info = MODULES[m];
        if (info.testOnly && mode === "live") out.push(problem(where, `${info.name}: ${info.testOnly}`));
        else if (info.needs !== zone.shape) out.push(problem(where, `${info.name} needs a drawn ${info.needs}.`));
        else if (info.model && zone.runOn === "gateway" && !ready) out.push(problem(where, `${info.name} needs a model that finds people, and this gateway has none that works${ability?.models[0]?.problem ? ` (${ability.models[0].problem})` : ""}.`));
      }
      if (z.modules.includes("crowd-density") && area && !area.capacity) out.push(problem(where, `set how many people is crowded for ${area.name} first (Building).`));
      if (z.modules.includes("doorway-count") && area) {
        // The camera and the gateway would each count the same person.
        const other = doors.get(`${cam.id}|${area.id}`);
        if (other && other !== zone.runOn) out.push(problem(where, `${area.name} would be counted twice, by the camera and by the gateway.`));
        doors.set(`${cam.id}|${area.id}`, zone.runOn);
      }
    }
  }
  return [...new Set(out)];
}
