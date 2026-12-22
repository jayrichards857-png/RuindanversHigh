/**
 * What a school's building is made of. Each school sets up its own
 * (src/server/building.ts). A new school starts with one building, three
 * floors and seven bathrooms, and can change all of it.
 */
import type { FloorId } from "./types";

export interface Building {
  id: string;
  name: string;
}

export interface Floor {
  /** Unique in the school. Teachers, bathrooms and areas point at it. */
  number: FloorId;
  buildingId: string;
  /** Only for the order on the screen: 0 is the ground floor, -1 a basement. */
  level: number;
  name: string;
}

export const AREA_KINDS = {
  hallway: "Hallway",
  stairwell: "Stairwell",
  "back-hallway": "Back hallway",
  entrance: "Building entrance",
  cafeteria: "Cafeteria",
  library: "Library",
  gym: "Gym",
  common: "Common area",
} as const;
export type AreaKind = keyof typeof AREA_KINDS;
export const AREA_KIND_IDS = Object.keys(AREA_KINDS) as AreaKind[];

/** A shared area. Bathrooms, changing rooms and locker rooms are never one of these, so no camera can be assigned to them. */
export interface Area {
  id: string;
  kind: AreaKind;
  floor: FloorId;
  name: string;
  /** People at which it counts as crowded. Without one there is no crowd alert. */
  capacity?: number;
  /** Add up the cameras (each sees a different part), or take the highest (their views overlap). */
  addCameras?: boolean;
}

const PRIVATE = /\b(bath ?rooms?|rest ?rooms?|toilets?|wash ?rooms?|lavator(?:y|ies)|wc|stalls?|urinals?|chang(?:e|ing)[ -]?(?:rooms?|areas?)|locker[ -]?rooms?|showers?|dressing[ -]?rooms?|undress(?:ing)?|nurse'?s? exam)\b/i;

/** True when a name points at a place no camera may watch. A second check: the first is that such places aren't on the list of kinds. */
export const soundsPrivate = (name: string) => PRIVATE.test(name.replace(/[_-]+/g, " "));

export const DEFAULT_BUILDINGS: Building[] = [{ id: "main", name: "Main building" }];
export const DEFAULT_FLOORS: Floor[] = [
  { number: 1, buildingId: "main", level: 1, name: "First floor" },
  { number: 2, buildingId: "main", level: 2, name: "Second floor" },
  { number: 3, buildingId: "main", level: 3, name: "Third floor" },
];
/** What a new school starts with. None of these is monitored until a sensor or camera is assigned. */
export const DEFAULT_AREAS: Area[] = [
  { id: "hall-1", kind: "hallway", floor: 1, name: "First-floor hallway" },
  { id: "stairs-1", kind: "stairwell", floor: 1, name: "First-floor stairs" },
  { id: "hall-2", kind: "hallway", floor: 2, name: "Second-floor hallway" },
  { id: "stairs-2", kind: "stairwell", floor: 2, name: "Second-floor stairs" },
  { id: "hall-3", kind: "hallway", floor: 3, name: "Third-floor hallway" },
  { id: "stairs-3", kind: "stairwell", floor: 3, name: "Third-floor stairs" },
];

/** Floors in the order people expect: building by building, bottom to top. */
export function sortFloors(floors: Floor[], buildings: Building[]): Floor[] {
  const order = new Map(buildings.map((b, i) => [b.id, i]));
  return [...floors].sort((a, b) => (order.get(a.buildingId) ?? 0) - (order.get(b.buildingId) ?? 0) || a.level - b.level || a.number - b.number);
}

export function floorLabels(floors: Floor[], buildings: Building[]): Record<FloorId, string> {
  const several = buildings.length > 1;
  const building = new Map(buildings.map((b) => [b.id, b.name]));
  return Object.fromEntries(floors.map((f) => [f.number, several ? `${building.get(f.buildingId) ?? "Building"}, ${f.name.toLowerCase()}` : f.name]));
}
