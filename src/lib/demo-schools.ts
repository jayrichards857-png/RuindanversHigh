/**
 * The three fictional demo schools. Every person, room and record here is
 * made up. Each school is built from the shared building template (seven
 * bathrooms, nurse, main office, library, counseling) with its own people,
 * hallway details and pass rules, so the codes open genuinely different schools.
 *
 * Demo codes are NOT credentials. They open a demo school with fictional data
 * only. Real schools sign in with email and password through an invitation.
 */
import { TEMPLATE_DIRECTORY, areasOf, makeLocalizer, type SchoolDirectory } from "./school";
import type { FacilityId, Settings } from "./types";

export const DEMO_CODES = ["RPS-DEMO-1042", "RPS-DEMO-2085", "RPS-DEMO-3016"] as const;
export type DemoCode = (typeof DEMO_CODES)[number];

export const isDemoCode = (code: string): code is DemoCode => (DEMO_CODES as readonly string[]).includes(code.trim().toUpperCase());

type Person = [title: string, first: string, last: string];

interface DemoSchoolSpec {
  code: DemoCode;
  name: string;
  district: string;
  districtId: string;
  enrollment: number;
  tagline: string;
  /** What is different about this school's rules, shown on the selection screen. */
  rules: string[];
  /** Template teacher id → this school's teacher (subject and room stay with the classroom). */
  teachers?: Record<string, Person>;
  /** Assistant principal, principal, office manager, IT director, district administrator. */
  admins?: [Person, Person, Person, Person, Person];
  monitor?: string;
  substitutes?: string[];
  /** 50 students in template roster order: [first, last]. Restroom use follows the template. */
  students?: [string, string][];
  doorwayNames?: [string, string, string];
  sensorNames?: [string, string, string];
  /** Hallway camera watch areas in template order (four per floor): [name, area, view]. */
  zoneNames?: [string, string, string][];
  /** Simulated demand per bathroom relative to normal (drives the camera simulation). */
  lift?: Partial<Record<FacilityId, number>>;
  settings: (s: Settings) => void;
}

const SPECS: DemoSchoolSpec[] = [
  {
    code: "RPS-DEMO-1042",
    name: "Ridgeline High School",
    district: "Demo Unified School District",
    districtId: "demo-unified",
    enrollment: 1180,
    tagline: "Bathrooms approve automatically when there is room.",
    rules: ["Bathroom passes: 8 minutes", "Auto-approve when there is room", "Full bathroom: the teacher decides"],
    settings: () => {},
  },
  {
    code: "RPS-DEMO-2085",
    name: "Cedar Valley High School",
    district: "Demo North County Schools",
    districtId: "demo-north-county",
    enrollment: 940,
    tagline: "Shorter passes and smaller bathroom limits.",
    rules: ["Bathroom passes: 6 minutes", "Smaller bathroom limits", "Full bathroom: the student waits"],
    teachers: {
      "t-okafor": ["Ms.", "Naomi", "Whitlock"],
      "t-raman": ["Mr.", "Gareth", "Lindell"],
      "t-brooks": ["Ms.", "Yvonne", "Castellano"],
      "t-lindqvist": ["Mr.", "Desmond", "Achebe"],
      "t-molina": ["Mrs.", "Ingrid", "Halvorsen"],
      "t-tran": ["Mr.", "Tobias", "Vance"],
      "t-bello": ["Ms.", "Marisol", "Quintero"],
      "t-kowalski": ["Mr.", "Callum", "Fairbairn"],
    },
    monitor: "Ms. Opal Trask",
    admins: [
      ["Dr.", "Celeste", "Moreau"],
      ["Mr.", "Victor", "Ames"],
      ["Ms.", "Joanna", "Pruitt"],
      ["Mr.", "Rafael", "Ibarra"],
      ["Dr.", "Helen", "Ostrowski"],
    ],
    substitutes: ["Ms. Larkin", "Mr. Abara", "Mrs. Seong", "Mr. Dunmore"],
    students: [
      ["Kai", "Morgan"], ["Elena", "Vasquez"], ["Marcus", "Bell"], ["Anika", "Shah"], ["Tyler", "Brennan"], ["Imani", "Okoro"], ["Dylan", "Fraser"], ["Hannah", "Lowe"],
      ["Julia", "Bergstrom"], ["Andre", "Whitley"], ["Keira", "Donovan"], ["Rohan", "Mehta"], ["Tessa", "Lund"], ["Jaden", "Pryor"],
      ["Natalie", "Herrera"], ["Simon", "Achterberg"], ["Farah", "Siddiqui"], ["Cole", "Jennings"], ["Bianca", "Moretti"], ["Diego", "Salas"],
      ["Riley", "Sandoval"], ["Grant", "Holloway"], ["Eva", "Lindgren"], ["Marco", "Russo"], ["Clara", "Weiss"], ["Nathan", "Pike"],
      ["Sophie", "Tanaka"], ["Victor", "Alonzo"], ["Jasmine", "Oyelaran"], ["Peter", "Kovacs"], ["Elise", "Moreland"], ["Omar", "Haddad"],
      ["Audrey", "Kessler"], ["Ryan", "Castillo"], ["Leah", "Abernathy"], ["Connor", "Daly"], ["Maren", "Holt"], ["Xavier", "Pena"],
      ["Talia", "Brandt"], ["Sky", "Hartley"], ["Daphne", "Rowe"], ["Elliot", "Crane"], ["Wren", "Ashby"], ["Hugo", "Barrett"],
      ["Paige", "Wilder"], ["Malik", "Freeman"], ["Yara", "Mansour"], ["Gavin", "Reilly"], ["Lucia", "Ferrante"], ["Isaiah", "Booker"],
    ],
    doorwayNames: ["North hall, by Rooms 104–106", "Main hall, by Rooms 204–206", "South hall, by Rooms 304–308"],
    sensorNames: ["North stairwell", "Main stairwell", "South wing hallway"],
    zoneNames: [
      ["Gym hallway", "in the gym hallway", "Looking down the first-floor hall toward the gym doors"],
      ["Under the north stairwell", "under the north stairwell", "Alcove beneath the north stairs, by Room 102"],
      ["Under the south stairwell", "under the south stairwell", "Alcove beneath the south stairs, by Room 115"],
      ["Back hallway by the auditorium", "in the back hallway by the auditorium", "Dead-end hall toward the auditorium's side doors"],
      ["Science wing hallway", "in the science wing hallway", "Looking down the second-floor science wing"],
      ["Under the main stairwell", "under the main stairwell", "Alcove beneath the main stairs to the third floor"],
      ["North stairwell, second floor", "at the second-floor north stairwell", "Landing and alcove of the north stairs"],
      ["Art wing back hallway", "in the art wing back hallway", "Short hall past the art rooms to the fire exit"],
      ["South wing hallway", "in the third-floor south wing hallway", "Looking down the south wing from Room 302"],
      ["Third-floor north stairwell landing", "on the third-floor north stairwell landing", "Top landing of the north stairs"],
      ["Third-floor main stairwell landing", "on the third-floor main stairwell landing", "Top landing of the main stairs"],
      ["Media center back hallway", "in the media center back hallway", "Quiet hall behind the media center, toward the fire exit"],
    ],
    lift: { "b1-girls": 1.1, "b2-girls": 1.3, "b3-boys": 2.2, "b3-girls": 1.0 },
    settings: (s) => {
      for (const id of ["b1-boys", "b1-girls", "b2-boys", "b2-girls", "b3-boys", "b3-girls", "b3-neutral"]) {
        s.policies[id].timeLimitMin = 6;
        s.policies[id].maxConcurrent = id === "b3-neutral" ? 1 : 2;
      }
      s.facilityCapacity = { "b1-boys": 4, "b1-girls": 4, "b2-boys": 3, "b2-girls": 3, "b3-boys": 3, "b3-girls": 3, "b3-neutral": 1 };
      s.autoApproval.whenFull = "wait";
      s.classPassLimit = 2;
      s.general.timezone = "America/Denver";
    },
  },
  {
    code: "RPS-DEMO-3016",
    name: "Harbor Point Academy",
    district: "Demo Coastal Schools",
    districtId: "demo-coastal",
    enrollment: 620,
    tagline: "Teachers approve every pass; sensors are advisory only.",
    rules: ["Bathroom passes: 10 minutes", "Automatic approval off: teachers decide", "Unreliable sensor: pass limits only"],
    teachers: {
      "t-okafor": ["Mr.", "Leon", "Hargrove"],
      "t-raman": ["Ms.", "Delphine", "Arceneaux"],
      "t-brooks": ["Mr.", "Ibrahim", "Sato"],
      "t-lindqvist": ["Ms.", "Rosalind", "Kerr"],
      "t-molina": ["Mrs.", "Beatriz", "Monteiro"],
      "t-tran": ["Mr.", "Grayson", "Pell"],
      "t-bello": ["Ms.", "Odette", "Fontaine"],
      "t-kowalski": ["Mr.", "Wesley", "Tamura"],
    },
    monitor: "Mr. Hollis Vance",
    admins: [
      ["Dr.", "Adaeze", "Nnamdi"],
      ["Ms.", "Frances", "Lyle"],
      ["Mr.", "Curtis", "Mabry"],
      ["Ms.", "Leila", "Farouk"],
      ["Dr.", "Martin", "Szabo"],
    ],
    substitutes: ["Mr. Kearney", "Ms. Odum", "Mrs. Varga", "Mr. Lim"],
    students: [
      ["Rowan", "Ellis"], ["Gemma", "Strauss"], ["Jonas", "Whitcombe"], ["Nadia", "Karimi"], ["Felipe", "Arroyo"], ["Zara", "Bassey"], ["Quentin", "Doyle"], ["Ivy", "Sorensen"],
      ["Lena", "Hoffmann"], ["Bryce", "Calloway"], ["Mira", "Desai"], ["Tristan", "Ogden"], ["Esme", "Galloway"], ["Rafael", "Duarte"],
      ["Celine", "Marchand"], ["Dominic", "Rhee"], ["Sana", "Qureshi"], ["August", "Lindholm"], ["Fiona", "Gallagher"], ["Mateus", "Rocha"],
      ["Avery", "Collins"], ["Reid", "Hammond"], ["Selma", "Aaltonen"], ["Bruno", "Esposito"], ["Juniper", "Pratt"], ["Kofi", "Asante"],
      ["Maeve", "Donnelly"], ["Arjun", "Rao"], ["Noelle", "Garnier"], ["Stefan", "Ilic"], ["Opal", "Whitmore"], ["Tariq", "Saleh"],
      ["Vera", "Lindstrom"], ["Emmett", "Hayes"], ["Cora", "Blackwood"], ["Silas", "Mercer"], ["Delia", "Ramos"], ["Ronan", "Keane"],
      ["Elsie", "Thornton"], ["Sage", "Morrow"], ["Tamsin", "Wolfe"], ["Hector", "Ybarra"], ["Willa", "Corbett"], ["Nico", "Albrecht"],
      ["Freya", "Lindahl"], ["Damon", "Foley"], ["Leona", "Mwangi"], ["Caspian", "Reed"], ["Ines", "Carvalho"], ["Abel", "Strand"],
    ],
    doorwayNames: ["Harbor wing, by Rooms 110–112", "Atrium hall, by Rooms 210–212", "Upper hall, by Rooms 310–316"],
    sensorNames: ["Harbor stairwell", "Atrium stairwell", "Upper west hallway"],
    zoneNames: [
      ["Atrium hallway", "in the atrium hallway", "Looking across the first-floor atrium hall"],
      ["Under the harbor stairwell", "under the harbor stairwell", "Alcove beneath the harbor-side stairs, by Room 106"],
      ["Under the courtyard stairwell", "under the courtyard stairwell", "Alcove beneath the courtyard-side stairs, by Room 119"],
      ["Back hallway by the cafeteria", "in the back hallway by the cafeteria", "Dead-end hall behind the cafeteria toward the loading door"],
      ["Commons hallway", "in the second-floor commons hallway", "Looking down the hall past the student commons"],
      ["Under the atrium stairwell", "under the atrium stairwell", "Alcove beneath the atrium stairs to the third floor"],
      ["Harbor stairwell, second floor", "at the second-floor harbor stairwell", "Landing and alcove of the harbor-side stairs"],
      ["Music wing back hallway", "in the music wing back hallway", "Short hall past the practice rooms to the fire exit"],
      ["Upper west hallway", "in the upper west hallway", "Looking down the third-floor west hall"],
      ["Third-floor harbor stairwell landing", "on the third-floor harbor stairwell landing", "Top landing of the harbor-side stairs"],
      ["Third-floor atrium stairwell landing", "on the third-floor atrium stairwell landing", "Top landing of the atrium stairs"],
      ["Library wing back hallway", "in the library wing back hallway", "Quiet hall behind the library, toward the fire exit"],
    ],
    lift: { "b1-girls": 1.0, "b2-boys": 1.6, "b2-girls": 1.2, "b3-neutral": 1.4 },
    settings: (s) => {
      for (const id of ["b1-boys", "b1-girls", "b2-boys", "b2-girls", "b3-boys", "b3-girls", "b3-neutral"]) {
        s.policies[id].timeLimitMin = 10;
        s.policies[id].approval = "teacher";
      }
      s.autoApproval.enabled = false;
      s.autoApproval.whenSensorUnreliable = "passes-only";
      s.facilityCapacity = { "b1-boys": 6, "b1-girls": 6, "b2-boys": 5, "b2-girls": 5, "b3-boys": 4, "b3-girls": 4, "b3-neutral": 2 };
      s.general.timezone = "America/New_York";
    },
  },
];

const T = TEMPLATE_DIRECTORY;
const TEMPLATE_ADMINS: Person[] = [
  ["Dr.", "Elena", "Marsh"],
  ["Mr.", "Robert", "Hale"],
  ["Ms.", "Carmen", "Ruiz"],
  ["Mr.", "Dev", "Anand"],
  ["Dr.", "Lauren", "Kim"],
];

/** Names that also belong to someone else in the template, so they are only replaced as part of a full name. */
const AMBIGUOUS = new Set(["Samuel", "Robert", "Kim", "Patel"]);

export interface DemoSchoolInfo {
  code: DemoCode;
  id: string;
  name: string;
  district: string;
  tagline: string;
  rules: string[];
}

export const DEMO_SCHOOLS: DemoSchoolInfo[] = SPECS.map((s) => ({ code: s.code, id: s.code.toLowerCase(), name: s.name, district: s.district, tagline: s.tagline, rules: s.rules }));

export function demoSchoolSettings(code: DemoCode, s: Settings) {
  SPECS.find((x) => x.code === code)!.settings(s);
}

/** Builds a demo school's directory from the template. */
export function demoDirectory(code: DemoCode): SchoolDirectory {
  const spec = SPECS.find((s) => s.code === code)!;
  const dir: SchoolDirectory = JSON.parse(JSON.stringify(T));
  const map: [string, string][] = [];
  const add = (from: string, to: string) => {
    if (from !== to) map.push([from, to]);
  };

  dir.school = { ...dir.school, id: code.toLowerCase(), code, name: spec.name, district: spec.district, districtId: spec.districtId, enrollment: spec.enrollment, demo: true };
  add(T.school.name, spec.name);
  add(T.school.district, spec.district);

  if (spec.teachers) {
    dir.teachers = T.teachers.map((t) => {
      const [title, first, last] = spec.teachers![t.id];
      const [tFirst] = t.name.split(" ");
      const tLast = t.displayName.split(" ").slice(1).join(" ");
      add(t.name, `${first} ${last}`);
      add(t.displayName, `${title} ${last}`);
      add(tLast, last);
      if (!AMBIGUOUS.has(tFirst)) add(tFirst, first);
      return { ...t, name: `${first} ${last}`, displayName: `${title} ${last}` };
    });
  }
  if (spec.admins) {
    dir.adminStaff = T.adminStaff.map((a, i) => {
      const [title, first, last] = spec.admins![i];
      const [tTitle, tFirst, tLast] = TEMPLATE_ADMINS[i];
      add(`${tTitle} ${tFirst} ${tLast}`, `${title} ${first} ${last}`);
      add(`${tFirst} ${tLast}`, `${first} ${last}`);
      add(`${tTitle} ${tLast}`, `${title} ${last}`);
      if (!AMBIGUOUS.has(tLast)) add(tLast, last);
      if (!AMBIGUOUS.has(tFirst)) add(tFirst, first);
      return { ...a, name: `${title} ${first} ${last}` };
    });
    const [title, first, last] = spec.admins[0];
    dir.personas.admin = { name: `${title} ${first} ${last}`, title: "Assistant Principal", short: `${title} ${last}` };
  }
  if (spec.monitor) dir.personas.monitor = { name: spec.monitor };
  if (spec.substitutes) {
    T.substitutes.forEach((s, i) => add(s, spec.substitutes![i]));
    dir.substitutes = [...spec.substitutes];
  }
  if (spec.students) {
    dir.students = T.students.map((st, i) => {
      const [first, last] = spec.students![i];
      add(`${st.firstName} ${st.lastName}`, `${first} ${last}`);
      if (!AMBIGUOUS.has(st.firstName)) add(st.firstName, first);
      return { ...st, firstName: first, lastName: last };
    });
  }
  if (spec.doorwayNames) dir.doorwaySensors = T.doorwaySensors.map((c, i) => ({ ...c, location: spec.doorwayNames![i] }));
  if (spec.zoneNames) dir.zones = T.zones.map((z, i) => ({ ...z, name: spec.zoneNames![i][0], area: spec.zoneNames![i][1], view: spec.zoneNames![i][2] }));
  dir.areas = areasOf(dir.zones);
  if (spec.sensorNames) dir.sensors = T.sensors.map((x, i) => ({ ...x, name: spec.sensorNames![i], area: spec.sensorNames![i].toLowerCase() }));
  dir.facilities = T.facilities.map((f) => {
    const set = dir.doorwaySensors.find((c) => c.floor === f.floor)!;
    return { ...f, sensorLocation: set.location, currentLift: spec.lift?.[f.id] ?? f.currentLift };
  });
  const localize = makeLocalizer(map) ?? ((t: string) => t);
  if (map.length) dir.chatStaff = T.chatStaff.map((c) => ({ name: localize(c.name), role: c.role }));
  dir.nameMap = map;
  return dir;
}
