/**
 * Reads a list of people out of a spreadsheet file (CSV), in the browser.
 *
 * School systems all name their columns differently, so many names are
 * understood ("Student First Name", "given name", "GradeLevel"…). Nothing here
 * decides anything: the server checks every person again (src/server/roster.ts).
 */
import { FLOORS } from "./school";
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** "201" and "b12" become "Room 201" and "Room B12"; "Library" stays. */
export const roomName = (s: string | undefined) => {
  const r = (s ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return /^[a-z]?-?\d+[a-z]?$/i.test(r) ? `Room ${r.toUpperCase()}` : r;
};

/** "Ms. Carter", or the full name for someone without a title. */
export const displayNameOf = (first: string, last: string, title: string | undefined) => (title ? `${title} ${last}` : `${first} ${last}`);

export interface FilePerson {
  role: "student" | "teacher" | "monitor";
  firstName: string;
  lastName: string;
  email: string;
  line: number;
  grade?: number;
  homeroom?: string;
  title?: string;
  teaches?: string;
  room?: string;
  floor?: number;
}

export interface FileResult {
  people: FilePerson[];
  /** Lines that were left out, and why. */
  skipped: { line: number; text: string }[];
  /** Which column was used for what, so it can be checked. */
  columns: { field: string; header: string }[];
}

/** A file that can't be used at all. The message is for the administrator. */
export class FileProblem extends Error {}

type Field = "role" | "first" | "last" | "name" | "email" | "grade" | "homeroomEmail" | "homeroom" | "title" | "teaches" | "room" | "floor";
const LABEL: Record<Field, string> = { role: "Role", first: "First name", last: "Last name", name: "Name", email: "Email", grade: "Grade", homeroomEmail: "Homeroom teacher", homeroom: "Homeroom teacher", title: "Title", teaches: "Subject", room: "Room", floor: "Floor" };

/** Column names, without spaces, signs and capitals. A leading "student", "teacher" or "staff" is ignored too. */
const NAMES: Record<Field, string[]> = {
  role: ["role", "type", "usertype", "persontype", "position"],
  first: ["firstname", "first", "givenname", "fname", "preferredfirstname", "namefirst"],
  last: ["lastname", "last", "surname", "familyname", "lname", "namelast"],
  name: ["name", "fullname", "displayname", "lastfirst", "namelastfirst"],
  email: ["email", "emailaddress", "mail", "schoolemail", "primaryemail", "loginemail", "username"],
  grade: ["grade", "gradelevel", "gradelvl", "gr", "yearlevel", "currentgrade"],
  homeroomEmail: ["homeroomteacheremail", "homeroomemail", "teacheremail", "advisoremail", "advisoryteacheremail"],
  homeroom: ["homeroomteacher", "homeroom", "homeroomteachername", "advisor", "advisory", "advisoryteacher", "hrteacher", "teacher", "teachername"],
  title: ["title", "prefix", "salutation", "honorific"],
  teaches: ["subject", "department", "teaches", "course"],
  room: ["room", "roomnumber", "classroom", "roomno", "location"],
  floor: ["floor", "level"],
};

const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");

function fieldOf(header: string): Field | undefined {
  const k = key(header);
  const fields = Object.keys(NAMES) as Field[];
  const exact = fields.find((f) => NAMES[f].includes(k));
  if (exact) return exact;
  const short = k.replace(/^(student|pupil|teacher|staff|user|person)s?/, "");
  return short ? fields.find((f) => NAMES[f].includes(short)) : undefined;
}

/** Splits a file into rows. Understands quotes, line breaks inside quotes, and commas, semicolons or tabs. */
export function parseTable(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const first = text.split("\n", 1)[0];
  const separator = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === separator) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const YEARS: Record<string, number> = { freshman: 9, freshmen: 9, sophomore: 10, junior: 11, senior: 12 };
export function readGrade(s: string): number | undefined {
  const word = YEARS[s.toLowerCase()];
  if (word) return word;
  const m = /^(?:grade|gr\.?)?\s*0*(\d{1,2})(?:\.0+)?(?:st|nd|rd|th)?(?:\s*grade)?$/i.exec(s);
  return m ? Number(m[1]) : undefined;
}

/** "Lee, Ana" and "Ana Lee" both mean Ana Lee. */
export function splitName(s: string): [string, string] {
  const comma = s.indexOf(",");
  if (comma > 0) return [s.slice(comma + 1).trim(), s.slice(0, comma).trim()];
  const words = s.split(/\s+/);
  return words.length > 1 ? [words[0], words.slice(1).join(" ")] : [s, ""];
}

/** Most schools number rooms by floor: 214 is on floor 2. Only a first guess, and only for floors RealPass knows. */
const floorFromRoom = (room: string) => {
  const n = Number(/^\D*(\d{1,2})\d\d\D?$/.exec(room)?.[1]);
  return FLOORS.some((f) => f.number === n) ? n : undefined;
};

function readRole(s: string): FilePerson["role"] | "admin" | undefined {
  const k = key(s);
  if (/^(student|pupil|learner)s?$/.test(k)) return "student";
  if (/^(teacher|faculty|instructor|staff)s?$/.test(k)) return "teacher";
  if (/^(hall)?monitors?$|^(school)?security$|^hallmonitor$/.test(k)) return "monitor";
  if (/admin|principal|dean|office/.test(k)) return "admin";
}

/** `everyone` is who the file is about when it has no "Role" column. */
export function readPeople(text: string, everyone: FilePerson["role"]): FileResult {
  if (text.startsWith("PK") || text.includes("\0")) throw new FileProblem("This is an Excel file. Open it in Excel or Google Sheets, choose “Save as” or “Download”, and pick CSV.");
  const rows = parseTable(text);
  const at = new Map<Field, number>();
  const columns: FileResult["columns"] = [];
  rows[0].forEach((h, i) => {
    const f = fieldOf(h);
    if (f && !at.has(f)) {
      at.set(f, i);
      columns.push({ field: LABEL[f], header: h });
    }
  });
  if (!at.has("email")) throw new FileProblem("There is no “Email” column. The first line of the file must name the columns, and everyone needs an email address.");
  if (!at.has("name") && !(at.has("first") && at.has("last"))) throw new FileProblem("There are no name columns. Use “First name” and “Last name”, or one “Name” column.");
  if (everyone === "student" && !at.has("grade") && !at.has("role")) throw new FileProblem("There is no “Grade” column. Students need a grade from 9 to 12.");

  const people: FilePerson[] = [];
  const skipped: FileResult["skipped"] = [];
  let line = 1;
  for (const row of rows.slice(1)) {
    line++;
    if (row.every((c) => !c)) continue;
    const get = (f: Field) => (at.has(f) ? (row[at.get(f)!] ?? "") : "");
    const said = get("role");
    const role = said ? readRole(said) : everyone;
    if (role === "admin") { skipped.push({ line, text: "Administrators can't be added from a file. Invite them one at a time." }); continue; }
    if (!role) { skipped.push({ line, text: `“${said}” is not a role RealPass knows. Use student, teacher or hall monitor.` }); continue; }
    const [first, last] = at.has("first") && at.has("last") ? [get("first"), get("last")] : splitName(get("name"));
    const p: FilePerson = { role, firstName: first, lastName: last, email: get("email"), line };
    if (role === "student") {
      p.grade = readGrade(get("grade"));
      p.homeroom = get("homeroomEmail") || get("homeroom") || undefined;
    }
    if (role === "teacher") {
      p.title = get("title") || undefined;
      p.teaches = get("teaches") || undefined;
      p.room = get("room") || undefined;
      const floor = Number(get("floor").replace(/\D/g, ""));
      p.floor = floor || floorFromRoom(get("room"));
    }
    people.push(p);
  }
  if (!people.length && !skipped.length) throw new FileProblem("There are no people in this file, only the line with column names.");
  return { people, skipped, columns };
}

export const EXAMPLE: Record<"student" | "teacher" | "monitor", string[][]> = {
  student: [["First name", "Last name", "Email", "Grade", "Homeroom teacher"], ["Ana", "Lee", "ana.lee@example.org", "9", "r.carter@example.org"], ["Sam", "Diaz", "sam.diaz@example.org", "11", ""]],
  teacher: [["Title", "First name", "Last name", "Email", "Subject", "Room", "Floor"], ["Ms.", "Rosa", "Carter", "r.carter@example.org", "Math", "101", "1"]],
  monitor: [["First name", "Last name", "Email"], ["Jo", "Park", "j.park@example.org"]],
};
