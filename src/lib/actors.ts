import type { Actor } from "./reducer";
import { PERSONA, getTeacher, studentName } from "./school";
import type { DemoState, Role } from "./types";

/** The person acting in a role (substitute names apply during coverage). */
export function actorFor(state: DemoState, role: Role): Actor {
  if (role === "admin") return { name: PERSONA.admin.name, role: "Administrator" };
  if (role === "teacher") {
    const c = state.coverage.find((x) => x.teacherId === PERSONA.teacherId);
    return c ? { name: `${c.substitute} (substitute)`, role: "Substitute" } : { name: getTeacher(PERSONA.teacherId)?.displayName ?? "Teacher", role: "Teacher" };
  }
  if (role === "monitor") return { name: PERSONA.monitor?.name ?? "Hall monitor", role: "Hall monitor" };
  return { name: studentName(PERSONA.studentId), role: "Student" };
}

/** Who is speaking in Teacher Chat for the current role (students and hall monitors have no access). */
export function chatIdentity(state: DemoState): { name: string; role: string; key: "teacher" | "admin" } | null {
  if (state.role === "admin") return { name: PERSONA.admin.short, role: PERSONA.admin.title, key: "admin" };
  if (state.role === "teacher") {
    const c = state.coverage.find((x) => x.teacherId === PERSONA.teacherId);
    const t = getTeacher(PERSONA.teacherId);
    if (!t) return null;
    return c ? { name: c.substitute, role: `Substitute · ${t.room}`, key: "teacher" } : { name: t.displayName, role: t.subject, key: "teacher" };
  }
  return null;
}
