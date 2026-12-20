import type {
  Destination,
  DestinationKind,
  DestinationPolicy,
  FacilityId,
  FloorId,
  Student,
  Teacher,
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
  id: "rhs",
  code: "RHS-001",
  districtId: DISTRICT.id,
  name: "Ridgeline High School",
  district: DISTRICT.name,
  enrollment: 1180,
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

export const PERSONA = {
  studentId: "s-jordan",
  teacherId: "t-okafor",
  admin: { name: "Dr. Elena Marsh", title: "Assistant Principal" },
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

export const BATHROOM_IDS = DESTINATIONS.filter((d) => d.kind === "bathroom").map((d) => d.id) as FacilityId[];

export const GENDER_LABEL: Record<NonNullable<Destination["gender"]>, string> = { boys: "Boys'", girls: "Girls'", neutral: "Gender-neutral" };

const ORIGINAL_NAMES = new Map(DESTINATIONS.map((d) => [d.id, { name: d.name, shortName: d.shortName }]));
const ORIGINAL_SCHOOL_NAME = SCHOOL.name;

/**
 * Applies administrator-edited names (destinations, school) to the shared
 * directory so every screen shows them. Idempotent; reset restores originals.
 */
export function syncDirectory(policies: Record<string, DestinationPolicy>, schoolName: string) {
  for (const d of DESTINATIONS) {
    const orig = ORIGINAL_NAMES.get(d.id)!;
    const custom = policies[d.id]?.name?.trim();
    d.name = custom || orig.name;
    d.shortName = custom || orig.shortName;
  }
  SCHOOL.name = schoolName.trim() || ORIGINAL_SCHOOL_NAME;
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
  /** The hallway camera whose view includes this entrance (one camera per floor). */
  cameraId: string;
  cameraLocation: string;
  /** Expected entries per minute at demand factor 1. */
  baseRate: number;
  /** Current demand relative to that bathroom's normal (simulated condition). */
  currentLift: number;
  /** Simulated share of crossings the entrance counter misses (drives reconciliation). */
  missRate: number;
}

const fac = (id: FacilityId, baseRate: number, currentLift: number, missRate: number): FacilityMeta => {
  const d = DESTINATIONS.find((x) => x.id === id)!;
  const cam = CAMERAS.find((c) => c.floor === d.floor)!;
  return { id, name: d.name, floor: d.floor, cameraId: cam.id, cameraLocation: cam.location, baseRate, currentLift, missRate };
};

/** Simulated hallway cameras: one per floor, looking down the hall at the bathroom entrances. */
export const CAMERAS: { id: string; floor: FloorId; location: string }[] = [
  { id: "CAM-1E", floor: 1, location: "East hall, facing Rooms 112–114" },
  { id: "CAM-2E", floor: 2, location: "Center hall, facing Rooms 220–222" },
  { id: "CAM-3E", floor: 3, location: "West hall, facing Rooms 310–314" },
];

export const FACILITIES: FacilityMeta[] = [
  fac("b1-boys", 0.5, 1.0, 0.01),
  fac("b1-girls", 0.55, 1.8, 0.004),
  fac("b2-boys", 0.4, 1.1, 0.012),
  fac("b2-girls", 0.45, 2.1, 0.014),
  fac("b3-boys", 0.32, 0.95, 0.07),
  fac("b3-girls", 0.34, 0.95, 0.05),
  fac("b3-neutral", 0.1, 1.0, 0.03),
];

export const FACILITY_IDS: FacilityId[] = FACILITIES.map((f) => f.id);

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

export const getStudent = (id: string) => studentIndex.get(id)!;
/** Bathrooms a simulated student would use (gender-neutral is open to everyone). */
export const bathroomsFor = (studentId: string) => {
  const r = studentIndex.get(studentId)?.restroom;
  return DESTINATIONS.filter((d) => d.kind === "bathroom" && (d.gender === "neutral" || !r || d.gender === r)).map((d) => d.id);
};
export const getTeacher = (id: string) => teacherIndex.get(id)!;
export const findTeacher = (id: string) => teacherIndex.get(id);
export const getDestination = (id: string) => destinationIndex.get(id)!;
export const getFacility = (id: FacilityId) => facilityIndex.get(id)!;
export const studentName = (id: string) => {
  const s = studentIndex.get(id);
  return s ? `${s.firstName} ${s.lastName}` : "Unknown student";
};
export const FLOOR_LABEL: Record<FloorId, string> = { 1: "First floor", 2: "Second floor", 3: "Third floor" };
