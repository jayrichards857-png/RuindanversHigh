import { DEFAULT_BUILDINGS, DEFAULT_FLOORS, floorLabels, type Area, type Building, type Floor } from "./building";
import type {
  Destination,
  DestinationKind,
  DestinationPolicy,
  FacilityId,
  FloorId,
  Student,
  Teacher,
  WatchZone,
} from "./types";

/** Every person and place below is fictional demo data. */
/**
 * Multi-school foundation: every demo record is scoped to SCHOOL.id, and the
 * district lists the schools it would manage. Only one school is configured in
 * this prototype; the identifiers keep data isolated if more are added.
 */
export const DISTRICT = {
  id: "dusd",
  name: "Demo Unified School District",
  schools: [{ id: "rhs", name: "Ridgeline High School", configured: true }],
};

export const SCHOOL = {
  id: "rps-demo-1042",
  code: "RPS-DEMO-1042",
  districtId: DISTRICT.id,
  name: "Ridgeline High School",
  district: DISTRICT.name,
  enrollment: 1180,
  /** Demo schools hold only fictional data and offer the demo controls. */
  demo: true,
  timezone: "America/Chicago",
};

/** Substitute teachers available for classroom coverage (fictional). */
export const SUBSTITUTES = ["Ms. Diaz", "Mr. Whitaker", "Mrs. Patel", "Mr. Osei"];

/** Administrative staff and their roles (fictional). */
export const ADMIN_STAFF = [
  { name: "Dr. Elena Marsh", role: "Assistant Principal", scope: "School", capabilities: ["Policies", "Escalations", "Building", "Audit log", "Exceptions"] },
  { name: "Mr. Robert Hale", role: "Principal", scope: "School", capabilities: ["All school settings", "Permissions", "Audit log"] },
  { name: "Ms. Carmen Ruiz", role: "Office manager", scope: "School", capabilities: ["Announcements", "Destination status", "Front-office approvals"] },
  { name: "Mr. Dev Anand", role: "IT director", scope: "School", capabilities: ["Integrations", "Privacy settings", "Audit log (read-only)"] },
  { name: "Dr. Lauren Kim", role: "District administrator", scope: "District", capabilities: ["Multi-school analytics", "District policies", "School onboarding"] },
];

/**
 * The people the current session acts as. Demo schools have one fictional
 * account per role; a signed-in user at a real school fills the slot for their
 * own role from their membership (see applyDirectory).
 */
export const PERSONA = {
  studentId: "s-jordan",
  teacherId: "t-okafor",
  admin: { name: "Dr. Elena Marsh", title: "Assistant Principal", short: "Dr. Marsh" },
  monitor: { name: "Mr. Walter Quill" },
};

export const TEACHERS: Teacher[] = [
  { id: "t-okafor", name: "Samuel Okafor", displayName: "Mr. Okafor", subject: "Biology", room: "Room 214", floor: 2 },
  { id: "t-raman", name: "Priya Raman", displayName: "Ms. Raman", subject: "English 10", room: "Room 108", floor: 1 },
  { id: "t-brooks", name: "Daniel Brooks", displayName: "Mr. Brooks", subject: "Algebra II", room: "Room 302", floor: 3 },
  { id: "t-lindqvist", name: "Hannah Davis", displayName: "Ms. Davis", subject: "World History", room: "Room 117", floor: 1 },
  { id: "t-molina", name: "Teresa Molina", displayName: "Mrs. Molina", subject: "Spanish II", room: "Room 226", floor: 2 },
  { id: "t-tran", name: "Kevin Tran", displayName: "Mr. Tran", subject: "Physics", room: "Room 318", floor: 3 },
  { id: "t-bello", name: "Aisha Bello", displayName: "Ms. Bello", subject: "Art & Design", room: "Room 131", floor: 1 },
  { id: "t-kowalski", name: "Robert Kowalski", displayName: "Mr. Kowalski", subject: "Computer Science", room: "Room 309", floor: 3 },
];

const roster: Record<string, [string, string, Student["grade"]][]> = {
  "t-okafor": [
    ["Jordan", "Rivera", 10],
    ["Maya", "Chen", 10],
    ["Elijah", "Foster", 10],
    ["Sofia", "Delgado", 10],
    ["Noah", "Patel", 10],
    ["Amara", "Nwosu", 10],
    ["Liam", "O'Connor", 10],
    ["Grace", "Kim", 10],
  ],
  "t-raman": [
    ["Ava", "Thompson", 10],
    ["Lucas", "Martins", 10],
    ["Zoe", "Hassan", 10],
    ["Ethan", "Wright", 10],
    ["Mia", "Johansson", 10],
    ["Caleb", "Reyes", 10],
  ],
  "t-brooks": [
    ["Isabella", "Romero", 11],
    ["Owen", "Park", 11],
    ["Layla", "Ahmed", 11],
    ["Henry", "Walsh", 11],
    ["Chloe", "Dubois", 11],
    ["Mateo", "Silva", 11],
  ],
  "t-lindqvist": [
    ["Harper", "Quinn", 9],
    ["Jackson", "Moore", 9],
    ["Nora", "Bianchi", 9],
    ["Aiden", "Clarke", 9],
    ["Lily", "Nakamura", 9],
    ["Gabriel", "Ortiz", 9],
  ],
  "t-molina": [
    ["Emma", "Sullivan", 11],
    ["Benjamin", "Cho", 11],
    ["Aaliyah", "Grant", 11],
    ["Samuel", "Petrov", 11],
    ["Ruby", "Fischer", 11],
    ["Isaac", "Mendoza", 11],
  ],
  "t-tran": [
    ["Scarlett", "Price", 12],
    ["Leo", "Fernandes", 12],
    ["Hazel", "Adeyemi", 12],
    ["Wyatt", "Morales", 12],
    ["Stella", "Novak", 12],
    ["Julian", "Baptiste", 12],
  ],
  "t-bello": [
    ["Aria", "Coleman", 9],
    ["Ezra", "Kaur", 9],
    ["Penelope", "Ross", 9],
    ["Miles", "Okonkwo", 9],
    ["Violet", "Hughes", 9],
    ["Theo", "Laurent", 9],
  ],
  "t-kowalski": [
    ["Luna", "Garcia", 12],
    ["Adrian", "Stone", 12],
    ["Iris", "Yamamoto", 12],
    ["Felix", "Bauer", 12],
    ["Camila", "Torres", 12],
    ["Jonah", "Whitfield", 12],
  ],
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/**
 * Which restrooms each simulated student uses, so background passes look
 * consistent. Fictional demo attribute; the demo student (Jordan) always
 * chooses for themself.
 */
const USES_GIRLS = new Set(["Maya", "Sofia", "Amara", "Grace", "Ava", "Zoe", "Mia", "Isabella", "Layla", "Chloe", "Nora", "Lily", "Emma", "Aaliyah", "Ruby", "Scarlett", "Hazel", "Stella", "Aria", "Penelope", "Violet", "Luna", "Iris", "Camila"]);
const USES_NEUTRAL = new Set(["Harper", "Ezra", "Jordan"]);

export const STUDENTS: Student[] = Object.entries(roster).flatMap(([teacherId, list]) =>
  list.map(([firstName, lastName, grade]) => ({
    id: `s-${slug(firstName)}`,
    firstName,
    lastName,
    grade,
    teacherId,
    restroom: USES_NEUTRAL.has(firstName) ? ("neutral" as const) : USES_GIRLS.has(firstName) ? ("girls" as const) : ("boys" as const),
  })),
);

export const DESTINATIONS: Destination[] = [
  { id: "b1-boys", name: "First-floor boys' bathroom", shortName: "1F boys'", kind: "bathroom", gender: "boys", floor: 1, location: "East hall, near Room 112", facilityId: "b1-boys" },
  { id: "b1-girls", name: "First-floor girls' bathroom", shortName: "1F girls'", kind: "bathroom", gender: "girls", floor: 1, location: "East hall, near Room 114", facilityId: "b1-girls" },
  { id: "b2-boys", name: "Second-floor boys' bathroom", shortName: "2F boys'", kind: "bathroom", gender: "boys", floor: 2, location: "Center hall, near Room 220", facilityId: "b2-boys" },
  { id: "b2-girls", name: "Second-floor girls' bathroom", shortName: "2F girls'", kind: "bathroom", gender: "girls", floor: 2, location: "Center hall, near Room 222", facilityId: "b2-girls" },
  { id: "b3-boys", name: "Third-floor boys' bathroom", shortName: "3F boys'", kind: "bathroom", gender: "boys", floor: 3, location: "West hall, near Room 310", facilityId: "b3-boys" },
  { id: "b3-girls", name: "Third-floor girls' bathroom", shortName: "3F girls'", kind: "bathroom", gender: "girls", floor: 3, location: "West hall, near Room 312", facilityId: "b3-girls" },
  { id: "b3-neutral", name: "Third-floor gender-neutral bathroom", shortName: "3F all-gender", kind: "bathroom", gender: "neutral", floor: 3, location: "West hall, near Room 314", facilityId: "b3-neutral" },
  { id: "nurse", name: "Nurse", shortName: "Nurse", kind: "nurse", floor: 1, location: "Health office, Room 104" },
  { id: "office", name: "Main office", shortName: "Main office", kind: "office", floor: 1, location: "Front entrance, Room 100" },
  { id: "library", name: "Library", shortName: "Library", kind: "library", floor: 2, location: "Media center, Room 240" },
  { id: "counseling", name: "Counseling center", shortName: "Counseling", kind: "counseling", floor: 1, location: "Student services, Room 110" },
];

export type PlaceGroup = "boys" | "girls" | "neutral" | "other";
export const PLACE_GROUP_LABEL: Record<PlaceGroup, string> = { boys: "Boys' bathrooms", girls: "Girls' bathrooms", neutral: "All-gender bathrooms", other: "Other places" };

/**
 * The one place that decides how bathrooms are separated: boys', girls',
 * all-gender, then everything that is not a bathroom. Every list, table and
 * menu uses this. Empty groups are left out.
 */
export function placeGroups(list: Destination[] = DESTINATIONS): { key: PlaceGroup; label: string; places: Destination[] }[] {
  const groupOf = (d: Destination): PlaceGroup => (d.kind === "bathroom" ? (d.gender ?? "neutral") : "other");
  return (Object.keys(PLACE_GROUP_LABEL) as PlaceGroup[])
    .map((key) => ({ key, label: PLACE_GROUP_LABEL[key], places: list.filter((d) => groupOf(d) === key).sort((a, b) => (key === "other" ? 0 : a.floor - b.floor)) }))
    .filter((g) => g.places.length > 0);
}
/** Only the bathrooms, separated the same way. */
export const bathroomGroups = () => placeGroups(DESTINATIONS.filter((d) => d.kind === "bathroom")).map((g) => ({ ...g, ids: g.places.map((d) => d.id as FacilityId) }));

/** Every bathroom, in the order the groups list them. */
export const BATHROOM_IDS = bathroomGroups().flatMap((g) => g.ids);

export const GENDER_LABEL: Record<NonNullable<Destination["gender"]>, string> = { boys: "Boys'", girls: "Girls'", neutral: "Gender-neutral" };

const ORIGINAL_NAMES = new Map(DESTINATIONS.map((d) => [d.id, { name: d.name, shortName: d.shortName, location: d.location }]));
let originalSchoolName = SCHOOL.name;

/**
 * Applies administrator-edited names and locations (destinations, school) to the shared
 * directory so every screen shows them. Idempotent; reset restores originals.
 */
export function syncDirectory(policies: Record<string, DestinationPolicy>, schoolName: string) {
  for (const d of DESTINATIONS) {
    const orig = ORIGINAL_NAMES.get(d.id)!;
    const custom = policies[d.id]?.name?.trim();
    d.name = custom || orig.name;
    d.shortName = custom || orig.shortName;
    d.location = policies[d.id]?.location?.trim() || orig.location;
  }
  SCHOOL.name = schoolName.trim() || originalSchoolName;
}

const policy = (timeLimitMin: number, maxConcurrent: number, approval: DestinationPolicy["approval"] = "teacher"): DestinationPolicy => ({
  timeLimitMin,
  maxConcurrent,
  approval,
  status: "available",
  enabled: true,
});

export const DEFAULT_POLICIES: Record<string, DestinationPolicy> = {
  "b1-boys": policy(8, 3, "auto"),
  "b1-girls": policy(8, 3, "auto"),
  "b2-boys": policy(8, 3, "auto"),
  "b2-girls": policy(8, 3, "auto"),
  "b3-boys": policy(8, 3, "auto"),
  "b3-girls": policy(8, 3, "auto"),
  "b3-neutral": policy(8, 1, "auto"),
  nurse: policy(20, 6),
  office: policy(12, 5),
  library: policy(25, 10),
  counseling: policy(20, 4),
};

export const REASONS: Record<DestinationKind, string[]> = {
  bathroom: ["Restroom break", "Not feeling well", "Personal care"],
  nurse: ["Not feeling well", "Scheduled medication", "Minor injury", "Nurse appointment"],
  office: ["Called to the office", "Early dismissal", "Drop off or pick up an item", "Attendance question"],
  library: ["Research for classwork", "Print materials", "Check out or return a book", "Quiet work time"],
  counseling: ["Scheduled counseling appointment", "Schedule or course question", "Talk with a counselor"],
};

export const KIND_LABEL: Record<DestinationKind, string> = {
  bathroom: "Bathrooms",
  nurse: "Nurse",
  office: "Main office",
  library: "Library",
  counseling: "Counseling",
};

export const DENIAL_REASONS = [
  "Please wait until after the lesson",
  "Too many students out of class right now",
  "Destination is busy — try again shortly",
  "Please see me first",
];

export interface FacilityMeta {
  id: FacilityId;
  name: string;
  floor: FloorId;
  /** Demo schools: the simulated doorway sensor that counts here (one set per floor). */
  sensorId: string;
  sensorLocation: string;
  /** Expected entries per minute at demand factor 1. */
  baseRate: number;
  /** Current demand relative to that bathroom's normal (simulated condition). */
  currentLift: number;
  /** Simulated share of crossings the entrance counter misses (drives reconciliation). */
  missRate: number;
}

const fac = (id: FacilityId, baseRate: number, currentLift: number, missRate: number): FacilityMeta => {
  const d = DESTINATIONS.find((x) => x.id === id)!;
  const set = DOORWAY_TEMPLATE.find((c) => c.floor === d.floor)!;
  return { id, name: d.name, floor: d.floor, sensorId: set.id, sensorLocation: set.location, baseRate, currentLift, missRate };
};

export interface DoorwaySensor {
  id: string;
  floor: FloorId;
  location: string;
}

/**
 * Simulated doorway sensors: one set per floor, a beam across each bathroom
 * doorway. They only know that something crossed, and which way. There is no
 * camera at a bathroom entrance, real or simulated.
 */
const DOORWAY_TEMPLATE: DoorwaySensor[] = [
  { id: "DOOR-1", floor: 1, location: "East hall, by Rooms 112–114" },
  { id: "DOOR-2", floor: 2, location: "Center hall, by Rooms 220–222" },
  { id: "DOOR-3", floor: 3, location: "West hall, by Rooms 310–314" },
];
export const DOORWAY_SENSORS: DoorwaySensor[] = DOORWAY_TEMPLATE.map((c) => ({ ...c }));

export const FACILITIES: FacilityMeta[] = [
  fac("b1-boys", 0.5, 1.0, 0.01),
  fac("b1-girls", 0.55, 1.8, 0.004),
  fac("b2-boys", 0.4, 1.1, 0.012),
  fac("b2-girls", 0.45, 2.1, 0.014),
  fac("b3-boys", 0.32, 0.95, 0.07),
  fac("b3-girls", 0.34, 0.95, 0.05),
  fac("b3-neutral", 0.1, 1.0, 0.03),
];


export const DEFAULT_CAPACITY: Record<FacilityId, number> = {
  "b1-boys": 5,
  "b1-girls": 5,
  "b2-boys": 4,
  "b2-girls": 4,
  "b3-boys": 4,
  "b3-girls": 4,
  "b3-neutral": 1,
};

/**
 * Simulated anonymous hallway sensors outside bathrooms. They count people
 * passing a point; they never identify anyone. Places not listed here are not
 * monitored at all.
 */
export const HALLWAY_SENSORS: { id: string; name: string; floor: FloorId; area: string }[] = [
  { id: "SEN-E1", name: "East stairwell", floor: 1, area: "east stairwell landing" },
  { id: "SEN-2S", name: "Second-floor stairwell", floor: 2, area: "second-floor stairwell" },
  { id: "SEN-3W", name: "West wing hallway", floor: 3, area: "third-floor west wing hallway" },
];

/**
 * Simulated hallway cameras with a watch area: four per floor, covering the
 * main hallway, the spaces under or beside both stairwells, and a quiet back
 * hallway. They count anonymous people and time how long each stays in view;
 * they never identify anyone and never look at a bathroom, its entrance, a
 * locker room or any other private space. Areas not listed here are not
 * monitored.
 */
export const HALLWAY_ZONES: WatchZone[] = [
  { id: "CAM-1M", areaId: "hall-1", floor: 1, kind: "hallway", name: "First-floor main hallway", area: "in the first-floor main hallway", view: "Looking down the main hall from the front office" },
  { id: "CAM-1U", areaId: "stairs-1", floor: 1, kind: "stairwell", name: "Under the east stairwell", area: "under the east stairwell", view: "Alcove beneath the east stairs, by Room 108" },
  { id: "CAM-1W", areaId: "stairs-1w", floor: 1, kind: "stairwell", name: "Under the west stairwell", area: "under the west stairwell", view: "Alcove beneath the west stairs, by Room 101" },
  { id: "CAM-1G", areaId: "back-1", floor: 1, kind: "back-hallway", name: "Back hallway by the gym", area: "in the back hallway by the gym", view: "Dead-end hall toward the gym's side doors" },
  { id: "CAM-2M", areaId: "hall-2", floor: 2, kind: "hallway", name: "Second-floor main hallway", area: "in the second-floor main hallway", view: "Looking down the center hall toward Room 230" },
  { id: "CAM-2U", areaId: "stairs-2", floor: 2, kind: "stairwell", name: "Under the west stairwell, second floor", area: "under the west stairwell on the second floor", view: "Alcove beneath the west stairs to the third floor" },
  { id: "CAM-2E", areaId: "stairs-2e", floor: 2, kind: "stairwell", name: "East stairwell, second floor", area: "at the second-floor east stairwell", view: "Landing and alcove of the east stairs" },
  { id: "CAM-2S", areaId: "back-2", floor: 2, kind: "back-hallway", name: "Science wing back hallway", area: "in the science wing back hallway", view: "Short hall past the science labs to the fire exit" },
  { id: "CAM-3M", areaId: "hall-3", floor: 3, kind: "hallway", name: "Third-floor main hallway", area: "in the third-floor main hallway", view: "Looking down the west hall from Room 301" },
  { id: "CAM-3L", areaId: "stairs-3", floor: 3, kind: "stairwell", name: "Third-floor east stairwell landing", area: "on the third-floor east stairwell landing", view: "Top landing of the east stairs" },
  { id: "CAM-3W", areaId: "stairs-3w", floor: 3, kind: "stairwell", name: "Third-floor west stairwell landing", area: "on the third-floor west stairwell landing", view: "Top landing of the west stairs" },
  { id: "CAM-3B", areaId: "back-3", floor: 3, kind: "back-hallway", name: "Library wing back hallway", area: "in the library wing back hallway", view: "Quiet hall behind the library, toward the fire exit" },
];

/** The school's buildings, floors and shared areas. Each school's own (applyDirectory). */
export const BUILDINGS: Building[] = DEFAULT_BUILDINGS.map((b) => ({ ...b }));
export const FLOORS: Floor[] = DEFAULT_FLOORS.map((f) => ({ ...f }));
const AREA_SIZE = { hallway: 60, stairwell: 20, "back-hallway": 15 };
/** A demo school's areas are the ones its simulated cameras watch. */
export const areasOf = (zones: WatchZone[]): Area[] => zones.map((z) => ({ id: z.areaId, kind: z.kind, floor: z.floor, name: z.name, capacity: AREA_SIZE[z.kind] }));
export const AREAS: Area[] = areasOf(HALLWAY_ZONES);

/** Staff who appear in Teacher Chat (fictional). */
export const CHAT_STAFF = [
  { name: "Mr. Okafor", role: "Biology" },
  { name: "Ms. Davis", role: "World History" },
  { name: "Ms. Raman", role: "English 10" },
  { name: "Mr. Brooks", role: "Algebra II" },
  { name: "Mrs. Molina", role: "Spanish II" },
  { name: "Mr. Tran", role: "Physics" },
  { name: "Ms. Bello", role: "Art & Design" },
  { name: "Mr. Kowalski", role: "Computer Science" },
  { name: "Dr. Marsh", role: "Assistant Principal" },
];

/** Median minutes a person spends inside, used by the facility model. */
export const DWELL_MEDIAN_MIN = 3.1;

const studentIndex = new Map(STUDENTS.map((s) => [s.id, s]));
const teacherIndex = new Map(TEACHERS.map((t) => [t.id, t]));
const destinationIndex = new Map(DESTINATIONS.map((d) => [d.id, d]));
const facilityIndex = new Map(FACILITIES.map((f) => [f.id, f]));

/* ------------------------------------------------------------------ */
/* Switching schools                                                   */
/* ------------------------------------------------------------------ */

/**
 * Everything that differs from one school to the next. It is plain JSON so the
 * server can store it per school and send it to the browser with the school's
 * records. The building is the school's own: a new school starts from the
 * template (three floors, seven bathrooms) and changes it from there.
 */
export interface SchoolDirectory {
  /** Goes up whenever a teacher or student changes (real schools and server demos). */
  rev?: number;
  school: { id: string; code: string; name: string; district: string; districtId: string; enrollment: number; demo: boolean; timezone: string };
  personas: { studentId: string; teacherId: string; admin: { name: string; title: string; short: string }; /** Missing in schools created before hall monitors existed. */ monitor?: { name: string } };
  teachers: Teacher[];
  students: Student[];
  substitutes: string[];
  adminStaff: typeof ADMIN_STAFF;
  chatStaff: { name: string; role: string }[];
  destinations: Destination[];
  facilities: FacilityMeta[];
  /** Bathrooms that were removed. Only their names are used, for older records. */
  oldPlaces?: Destination[];
  buildings: Building[];
  floors: Floor[];
  areas: Area[];
  /** Demo schools only. A real school's sensors are devices (src/server/devices.ts). */
  doorwaySensors: DoorwaySensor[];
  sensors: { id: string; name: string; floor: FloorId; area: string }[];
  /** Hallway camera watch areas (lingering during class). Empty for schools without them. */
  zones: WatchZone[];
  /** Template name → this school's name, used to localize scripted demo text. Demo schools only. */
  nameMap: [string, string][];
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The original (template) directory: Ridgeline High School, RPS-DEMO-1042. */
export const TEMPLATE_DIRECTORY: SchoolDirectory = clone({
  school: SCHOOL,
  personas: PERSONA,
  teachers: TEACHERS,
  students: STUDENTS,
  substitutes: SUBSTITUTES,
  adminStaff: ADMIN_STAFF,
  chatStaff: CHAT_STAFF,
  destinations: DESTINATIONS,
  facilities: FACILITIES,
  buildings: BUILDINGS,
  floors: FLOORS,
  areas: AREAS,
  doorwaySensors: DOORWAY_SENSORS,
  sensors: HALLWAY_SENSORS,
  zones: HALLWAY_ZONES,
  nameMap: [],
});

function replaceAll<T>(target: T[], items: T[]) {
  target.splice(0, target.length, ...clone(items));
}

let localizer: ((text: string) => string) | null = null;

/** Rewrites template names (scripted chat, seeded records) into the current school's names. */
export function localize(text: string): string {
  return localizer ? localizer(text) : text;
}

export function makeLocalizer(map: [string, string][]): ((text: string) => string) | null {
  if (!map.length) return null;
  const lookup = new Map(map);
  const escaped = [...lookup.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(?<![A-Za-z])(?:${escaped.join("|")})(?![A-Za-z])`, "g");
  return (text: string) => text.replace(re, (m) => lookup.get(m) ?? m);
}

let appliedKey = "";

/**
 * Installs a school's directory into the shared lookup tables, in place, so
 * every module that imported them sees the new school. The tables are shared by
 * the whole server, so the server only uses them inside compute() in
 * src/server/schools.ts, which never waits for anything. That is what keeps two
 * schools' requests from mixing. Database queries are limited to one school
 * separately; this only swaps names and building details.
 */
export function applyDirectory(dir: SchoolDirectory, personas?: Partial<SchoolDirectory["personas"]>) {
  const key = `${dir.school.id}:${dir.rev ?? ""}:${dir.teachers.length}:${dir.students.length}:${dir.school.name}`;
  // Who is asking differs for every request, so it is set each time. The rest only when the school or its roster changed.
  Object.assign(PERSONA, { monitor: { name: "Hall monitor" } }, clone(dir.personas), personas ? clone(personas) : {});
  if (key === appliedKey) return;
  appliedKey = key;
  Object.assign(SCHOOL, clone(dir.school));
  DISTRICT.id = dir.school.districtId;
  DISTRICT.name = dir.school.district;
  DISTRICT.schools = [{ id: dir.school.id, name: dir.school.name, configured: true }];
  replaceAll(TEACHERS, dir.teachers);
  replaceAll(STUDENTS, dir.students);
  replaceAll(SUBSTITUTES, dir.substitutes);
  replaceAll(ADMIN_STAFF, dir.adminStaff);
  replaceAll(CHAT_STAFF, dir.chatStaff);
  replaceAll(DESTINATIONS, dir.destinations);
  replaceAll(DOORWAY_SENSORS, dir.doorwaySensors);
  replaceAll(BUILDINGS, dir.buildings);
  replaceAll(FLOORS, dir.floors);
  replaceAll(AREAS, dir.areas);
  for (const k of Object.keys(FLOOR_LABEL)) delete FLOOR_LABEL[Number(k)];
  Object.assign(FLOOR_LABEL, floorLabels(dir.floors, dir.buildings));
  replaceAll(HALLWAY_SENSORS, dir.sensors);
  replaceAll(HALLWAY_ZONES, dir.zones ?? []);
  replaceAll(FACILITIES, dir.facilities);
  ORIGINAL_NAMES.clear();
  for (const d of DESTINATIONS) ORIGINAL_NAMES.set(d.id, { name: d.name, shortName: d.shortName, location: d.location });
  originalSchoolName = SCHOOL.name;
  studentIndex.clear();
  for (const x of STUDENTS) studentIndex.set(x.id, x);
  teacherIndex.clear();
  for (const x of TEACHERS) teacherIndex.set(x.id, x);
  destinationIndex.clear();
  for (const x of clone(dir.oldPlaces ?? [])) destinationIndex.set(x.id, x);
  for (const x of DESTINATIONS) destinationIndex.set(x.id, x);
  replaceAll(BATHROOM_IDS, bathroomGroups().flatMap((g) => g.ids));
  facilityIndex.clear();
  for (const x of FACILITIES) facilityIndex.set(x.id, x);
  localizer = makeLocalizer(dir.nameMap);
}

/** The directory currently installed (for the server to store, or tests). */
export function currentDirectory(): SchoolDirectory {
  return clone({ school: SCHOOL, personas: PERSONA, teachers: TEACHERS, students: STUDENTS, substitutes: SUBSTITUTES, adminStaff: ADMIN_STAFF, chatStaff: CHAT_STAFF, destinations: DESTINATIONS, facilities: FACILITIES, buildings: BUILDINGS, floors: FLOORS, areas: AREAS, doorwaySensors: DOORWAY_SENSORS, sensors: HALLWAY_SENSORS, zones: HALLWAY_ZONES, nameMap: [] });
}

/** Stands in for the student of a bathroom pass that is over (lib/bathroom-privacy.ts). */
const NOT_KEPT: Student = { id: "", firstName: "Name", lastName: "not kept", grade: 9, teacherId: "" };
export const getStudent = (id: string) => (id === "" ? NOT_KEPT : studentIndex.get(id)!);
/** Bathrooms a simulated student would use (gender-neutral is open to everyone). */
export const bathroomsFor = (studentId: string) => {
  const r = studentIndex.get(studentId)?.restroom;
  return DESTINATIONS.filter((d) => d.kind === "bathroom" && (d.gender === "neutral" || !r || d.gender === r)).map((d) => d.id);
};
export const getTeacher = (id: string) => teacherIndex.get(id)!;
export const findTeacher = (id: string) => teacherIndex.get(id);
/** "Math with Ms. Carter · Room 101", as far as it is known. */
export const classLine = (t: Teacher | undefined, substitute?: string) => (t ? [t.subject ? `${t.subject} with ${substitute ? `${substitute} (substitute)` : t.displayName}` : substitute ? `${substitute} (substitute)` : t.displayName, t.room].filter(Boolean).join(" · ") : "No homeroom teacher set");
/** People who are still at the school. */
export const currentTeachers = () => TEACHERS.filter((t) => !t.left);
export const currentStudents = () => STUDENTS.filter((s) => !s.left);
export const getDestination = (id: string) => destinationIndex.get(id)!;
export const getFacility = (id: FacilityId) => facilityIndex.get(id)!;
export const studentName = (id: string) => {
  const s = studentIndex.get(id);
  return s ? `${s.firstName} ${s.lastName}` : "Unknown student";
};
/** Each floor's name at this school, by number (applyDirectory keeps it up to date). */
export const FLOOR_LABEL: Record<FloorId, string> = floorLabels(DEFAULT_FLOORS, DEFAULT_BUILDINGS);
/** For small spaces: "Floor 2" where the school kept the usual name, and its own name otherwise. */
export const floorShort = (n: FloorId) => (BUILDINGS.length < 2 && DEFAULT_FLOORS.some((f) => f.number === n && f.name === FLOOR_LABEL[n]) ? `Floor ${n}` : (FLOOR_LABEL[n] ?? `Floor ${n}`));
