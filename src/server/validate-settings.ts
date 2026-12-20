/**
 * Deep validation of a school's settings after a patch is merged. The browser
 * UI only offers sensible values; this makes sure a hand-made request cannot
 * store anything else.
 */
import { ValidationError, bool, isObj, num, oneOf, str } from "@/lib/commands";
import type { Settings } from "@/lib/types";

const FACILITY_IDS = ["b1-boys", "b1-girls", "b2-boys", "b2-girls", "b3-boys", "b3-girls", "b3-neutral"] as const;
const SETTINGS_KEYS: (keyof Settings)[] = [
  "autoApproval", "autoDecideSeconds", "pendingExpiryMinutes", "backgroundActivity", "cameraFeedRunning", "simulationPaused", "aiAlerts",
  "classPassLimit", "classLimits", "maxSchoolwidePasses", "busyThresholdPct", "congestedThresholdPct", "facilityCapacity", "policies",
  "escalation", "periodRules", "gradeRules", "schedule", "general", "permissions", "privacy", "lingerMinutes",
];
/** Simulation controls: only demo schools have a simulation. */
export const SIMULATION_KEYS: (keyof Settings)[] = ["autoDecideSeconds", "backgroundActivity", "cameraFeedRunning", "simulationPaused", "aiAlerts"];

const fail = (m: string): never => {
  throw new ValidationError(m);
};
const obj = (v: unknown, name: string): Record<string, unknown> => (isObj(v) ? v : fail(`${name} must be an object`));

export function checkPatchKeys(patch: Record<string, unknown>) {
  for (const k of Object.keys(patch)) if (!SETTINGS_KEYS.includes(k as keyof Settings)) fail(`Unknown setting: ${k}`);
}

export function validatePolicy(p: unknown, name: string) {
  const o = obj(p, name);
  num(o, "timeLimitMin", { min: 1, max: 120 });
  num(o, "maxConcurrent", { min: 0, max: 200, int: true });
  oneOf(o, "approval", ["teacher", "auto"] as const);
  oneOf(o, "status", ["available", "unavailable", "closed"] as const);
  str(o, "statusReason", { max: 200, optional: true });
  num(o, "statusUntil", { min: 0, optional: true });
  bool(o, "enabled", false);
  str(o, "name", { max: 80, optional: true });
}

export function validateSettings(input: unknown): Settings {
  const s = obj(input, "settings");
  const aa = obj(s.autoApproval, "autoApproval");
  bool(aa, "enabled", false);
  oneOf(aa, "whenFull", ["teacher", "wait"] as const);
  oneOf(aa, "whenSensorUnreliable", ["teacher", "passes-only"] as const);
  oneOf(aa, "minAccuracy", ["high", "medium"] as const);
  bool(aa, "staffCanApproveFull", false);
  num(s, "autoDecideSeconds", { min: 0, max: 600 });
  num(s, "pendingExpiryMinutes", { min: 1, max: 60 });
  num(s, "lingerMinutes", { min: 2, max: 30, int: true, optional: true });
  for (const k of ["backgroundActivity", "cameraFeedRunning", "simulationPaused", "aiAlerts"]) bool(s, k, false);
  num(s, "classPassLimit", { min: 1, max: 30, int: true });
  for (const [k, v] of Object.entries(obj(s.classLimits, "classLimits"))) num({ [k]: v }, k, { min: 1, max: 30, int: true });
  num(s, "maxSchoolwidePasses", { min: 1, max: 1000, int: true });
  const busy = num(s, "busyThresholdPct", { min: 5, max: 100 })!;
  const cong = num(s, "congestedThresholdPct", { min: 5, max: 150 })!;
  if (cong <= busy) fail("The congested level must be higher than the busy level");
  const cap = obj(s.facilityCapacity, "facilityCapacity");
  for (const id of FACILITY_IDS) num(cap, id, { min: 0, max: 50, int: true });
  for (const [id, p] of Object.entries(obj(s.policies, "policies"))) validatePolicy(p, `policy ${id}`);
  const esc = obj(s.escalation, "escalation");
  for (const k of ["reminderBeforeMin", "overdueGraceMin", "unresolvedAfterMin", "returnConfirmMin"]) num(esc, k, { min: 0, max: 120 });
  const pr = obj(s.periodRules, "periodRules");
  for (const k of ["first", "morning", "lunch", "afternoon", "passing", "dismissal"]) {
    const r = obj(pr[k], `periodRules.${k}`);
    oneOf(r, "mode", ["standard", "auto-approve", "urgent-only"] as const);
    num(r, "noPassFirstMin", { min: 0, max: 90 });
    num(r, "noPassLastMin", { min: 0, max: 90 });
    if (r.classLimit !== null) num(r, "classLimit", { min: 1, max: 30, int: true });
  }
  const gr = obj(s.gradeRules, "gradeRules");
  for (const k of ["9", "10", "11", "12"]) {
    const r = obj(gr[k], `gradeRules.${k}`);
    if (r.dailyLimit !== null) num(r, "dailyLimit", { min: 0, max: 30, int: true });
    num(r, "extraMinutes", { min: -30, max: 30 });
    oneOf(r, "approval", ["inherit", "auto"] as const);
  }
  const sch = obj(s.schedule, "schedule");
  if (!Array.isArray(sch.schedules) || sch.schedules.length < 1 || sch.schedules.length > 12) fail("There must be 1 to 12 bell schedules");
  const ids = new Set<string>();
  for (const b of sch.schedules as unknown[]) {
    const bo = obj(b, "bell schedule");
    ids.add(str(bo, "id", { max: 60 })!);
    str(bo, "name", { max: 60 });
    if (!Array.isArray(bo.periods) || bo.periods.length > 16) fail("A bell schedule can have at most 16 periods");
    for (const p of bo.periods as unknown[]) {
      const po = obj(p, "period");
      str(po, "id", { max: 60 });
      str(po, "label", { max: 40 });
      str(po, "short", { max: 12 });
      const start = num(po, "start", { min: 0, max: 1440 })!;
      num(po, "end", { min: start, max: 1440 });
      oneOf(po, "kind", ["class", "lunch"] as const);
    }
  }
  const wd = obj(sch.weekdays, "weekdays");
  for (const k of ["1", "2", "3", "4", "5"]) if (typeof wd[k] !== "string" || !ids.has(wd[k] as string)) fail(`Weekday ${k} must use an existing bell schedule`);
  num(sch, "dismissalWindowMin", { min: 0, max: 60 });
  const g = obj(s.general, "general");
  str(g, "schoolName", { min: 1, max: 120 });
  const tz = str(g, "timezone", { max: 60 })!;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    fail("timezone is not a valid time zone");
  }
  num(g, "operatingStart", { min: 0, max: 1440 });
  num(g, "operatingEnd", { min: 0, max: 1440 });
  str(g, "academicYear", { max: 20 });
  const perm = obj(s.permissions, "permissions");
  for (const k of ["teacherSetClassLimit", "teacherGrantExtensions", "teacherEndPasses", "teacherSeeOccupancy", "substituteApprove", "substituteViewHistory", "studentSelfReturn", "studentSeeOccupancy"]) bool(perm, k, false);
  const pv = obj(s.privacy, "privacy");
  num(pv, "passRecordRetentionDays", { min: 1, max: 3650, int: true });
  num(pv, "anonymousEventRetentionHours", { min: 1, max: 720, int: true });
  num(pv, "auditRetentionYears", { min: 1, max: 20, int: true });
  oneOf(pv, "studentOccupancyDetail", ["level", "percent"] as const);
  return s as unknown as Settings;
}
