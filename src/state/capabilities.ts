"use client";

import { PERSONA } from "@/lib/school";
import { useDemo } from "./demo";

/** What the current demo role may do, from Settings → Permissions and coverage. */
export function useCapabilities() {
  const { state } = useDemo();
  const role = state.role;
  const perms = state.settings.permissions;
  const covering = state.coverage.find((c) => c.teacherId === PERSONA.teacherId);
  const teacher = role === "teacher";
  const sub = teacher && !!covering;
  return {
    role,
    substitute: sub ? covering!.substitute : undefined,
    approve: role === "admin" || (teacher && (!sub || perms.substituteApprove)),
    override: role === "admin" || (teacher && !sub),
    endPass: role === "admin" || (teacher && perms.teacherEndPasses),
    extend: role === "admin" || (teacher && perms.teacherGrantExtensions && !sub),
    setClassLimit: role === "admin" || (teacher && perms.teacherSetClassLimit && !sub),
    viewHistory: role !== "teacher" || !sub || perms.substituteViewHistory,
    seeOccupancy: role === "admin" || (teacher || role === "monitor" ? perms.teacherSeeOccupancy : perms.studentSeeOccupancy),
    selfReturn: perms.studentSelfReturn,
    manageExceptions: role === "admin" || (teacher && !sub),
  };
}
