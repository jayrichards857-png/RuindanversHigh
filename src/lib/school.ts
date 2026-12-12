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
  { id: "t-lindqvist", name: "Hannah Lindqvist", displayName: "Ms. Lindqvist", subject: "World History", room: "Room 117", floor: 1 },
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

export const STUDENTS: Student[] = Object.entries(roster).flatMap(([teacherId, list]) =>
  list.map(([firstName, lastName, grade]) => ({
    id: `s-${slug(firstName)}`,
    firstName,
    lastName,
    grade,
    teacherId,
  })),
);

export const DESTINATIONS: Destination[] = [
  { id: "bath-1", name: "First-floor bathroom", shortName: "1F bathroom", kind: "bathroom", floor: 1, location: "East wing, near Room 112", facilityId: "bath-1" },
  { id: "bath-2", name: "Second-floor bathroom", shortName: "2F bathroom", kind: "bathroom", floor: 2, location: "Center hall, near Room 220", facilityId: "bath-2" },
  { id: "bath-3", name: "Third-floor bathroom", shortName: "3F bathroom", kind: "bathroom", floor: 3, location: "West wing, near Room 310", facilityId: "bath-3" },
  { id: "nurse", name: "Nurse", shortName: "Nurse", kind: "nurse", floor: 1, location: "Health office, Room 104" },
  { id: "office", name: "Main office", shortName: "Main office", kind: "office", floor: 1, location: "Front entrance, Room 100" },
  { id: "library", name: "Library", shortName: "Library", kind: "library", floor: 2, location: "Media center, Room 240" },
  { id: "counseling", name: "Counseling center", shortName: "Counseling", kind: "counseling", floor: 1, location: "Student services, Room 110" },
];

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
  "bath-1": policy(8, 5),
  "bath-2": policy(8, 5),
  "bath-3": policy(8, 5),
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
  cameraId: string;
  cameraLocation: string;
  /** Expected entries per minute at demand factor 1. */
  baseRate: number;
  /** Current demand relative to that floor's normal (simulated condition). */
  currentLift: number;
  /** Simulated share of crossings the entrance counter misses (drives reconciliation). */
  missRate: number;
}

export const FACILITIES: FacilityMeta[] = [
  { id: "bath-1", name: "First-floor bathroom", floor: 1, cameraId: "CAM-1E", cameraLocation: "Hallway near Room 112", baseRate: 1.05, currentLift: 1.0, missRate: 0.01 },
  { id: "bath-2", name: "Second-floor bathroom", floor: 2, cameraId: "CAM-2E", cameraLocation: "Hallway near Room 220", baseRate: 0.85, currentLift: 1.9, missRate: 0.012 },
  { id: "bath-3", name: "Third-floor bathroom", floor: 3, cameraId: "CAM-3E", cameraLocation: "Hallway near Room 310", baseRate: 0.72, currentLift: 0.95, missRate: 0.07 },
];

export const FACILITY_IDS: FacilityId[] = ["bath-1", "bath-2", "bath-3"];

export const DEFAULT_CAPACITY: Record<FacilityId, number> = {
  "bath-1": 8,
  "bath-2": 7,
  "bath-3": 6,
};

/** Median minutes a person spends inside, used by the facility model. */
export const DWELL_MEDIAN_MIN = 3.1;

const studentIndex = new Map(STUDENTS.map((s) => [s.id, s]));
const teacherIndex = new Map(TEACHERS.map((t) => [t.id, t]));
const destinationIndex = new Map(DESTINATIONS.map((d) => [d.id, d]));
const facilityIndex = new Map(FACILITIES.map((f) => [f.id, f]));

export const getStudent = (id: string) => studentIndex.get(id)!;
export const getTeacher = (id: string) => teacherIndex.get(id)!;
export const findTeacher = (id: string) => teacherIndex.get(id);
export const getDestination = (id: string) => destinationIndex.get(id)!;
export const getFacility = (id: FacilityId) => facilityIndex.get(id)!;
export const studentName = (id: string) => {
  const s = studentIndex.get(id);
  return s ? `${s.firstName} ${s.lastName}` : "Unknown student";
};
export const FLOOR_LABEL: Record<FloorId, string> = { 1: "First floor", 2: "Second floor", 3: "Third floor" };
