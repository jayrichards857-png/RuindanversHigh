/**
 * The Clever page of a demo school. It answers the same questions as
 * /api/connections, but in the browser and with made-up people, so that anyone
 * can see how it works before there is an agreement with Clever.
 *
 * Nothing is sent to Clever or to the HallTempo server, nobody is added to the
 * demo school, and it starts over when the page is left. The screen says so.
 * Real schools never use this file: see src/server/connections.ts.
 */
import type { CleverPreview, listConnections } from "@/server/connections";
import type { PlanLine, RosterPlan } from "@/server/roster";

export type CleverStatus = Awaited<ReturnType<typeof listConnections>>["clever"];

const line = (name: string, role: PlanLine["role"], text: string): PlanLine => ({ name, role, text, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.org` });
const TEACHERS = ["Rosalind Achterberg", "Winston Abara", "Yolanda Prewitt"];
const STUDENTS: [string, number][] = [["Tobias Lindqvist", 9], ["Imani Okonedo", 9], ["Rafael Quintero", 10], ["Saoirse Gallagher", 10], ["Dmitri Volkov", 10], ["Priyanka Desai", 11], ["Callum Ferris", 11], ["Noelani Kahale", 12], ["Bastian Vogel", 12]];
const ADD = [...TEACHERS.map((n) => line(n, "teacher", "Teacher")), ...STUDENTS.map(([n, g]) => line(n, "student", `Student, grade ${g}`))];
const NOTES = [line(TEACHERS[2], "teacher", "No room yet. You can add it on the People page.")];
const NO_EMAIL = [{ ...line("Percival Nash", "student", "The email address is missing."), email: "" }];
const TOO_YOUNG = ["Juniper Hale", "Mateus Cordeiro", "Anneliese Roth"].map((n) => line(n, "student", "HallTempo works with grades 9 to 12."));

export function cleverExample(schoolName: string, by: string) {
  const [mine, other] = ["example-high", "example-middle"];
  const schools = [{ id: mine, name: schoolName }, { id: other, name: "Example Middle School" }];
  let status: CleverStatus = { available: true, testStandIn: false, connected: null, runs: [] };
  let inside = false;

  const plan = (school: string | null): RosterPlan => {
    const empty: RosterPlan = { add: [], change: [], leave: [], problems: [], notes: [], same: 0 };
    if (!school) return empty;
    if (school === other) return { ...empty, problems: TOO_YOUNG };
    return inside ? { ...empty, problems: NO_EMAIL, same: ADD.length } : { ...empty, add: ADD, problems: NO_EMAIL, notes: NOTES };
  };

  /** The same requests as the real page makes. */
  function answer(body: Record<string, unknown>): object {
    const c = status.connected;
    if (body.action === "connect") {
      status = { ...status, connected: { account: "district.admin@example.org", by, at: Date.now(), problem: null, people: false, signIn: true, nightly: false, district: "example", allowed: null, school: null, schoolName: "", onlyWay: 0 } };
      return {};
    }
    if (!c) throw new Error("The example isn't connected.");
    if (body.action === "disconnect") {
      inside = false;
      status = { ...status, connected: null, runs: [] };
      return { revoked: true };
    }
    if (body.action === "sign-in") {
      status = { ...status, connected: { ...c, signIn: body.on === true } };
      return {};
    }
    const school = typeof body.school === "string" ? body.school : c.school;
    const result: CleverPreview = { schools, school, plan: plan(school), tooMany: false, applied: body.action === "apply" };
    if (body.action === "apply") {
      const added = result.plan.add.length;
      inside ||= added > 0;
      status = {
        ...status,
        connected: { ...c, school, schoolName: schools.find((s) => s.id === school)!.name, nightly: body.nightly === true, people: true, onlyWay: inside ? ADD.length : 0 },
        runs: [{ at: Date.now(), ok: true, by, added, changed: 0, left: 0, problemCount: result.plan.problems.length } as CleverStatus["runs"][number], ...status.runs],
      };
    }
    return result;
  }
  return { status: () => status, answer };
}
