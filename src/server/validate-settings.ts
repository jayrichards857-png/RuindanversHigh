/**
 * Deep validation of a school's settings after a patch is merged. The browser
 * UI only offers sensible values; this makes sure a hand-made request cannot
 * store anything else.
 */
import { ValidationError, bool, isObj, num, oneOf, str } from "@/lib/commands";
import { DESTINATIONS, FACILITIES, findTeacher } from "@/lib/school";
import type { Settings } from "@/lib/types";

const SETTINGS_KEYS: (keyof Settings)[] = [
  "autoApproval", "autoDecideSeconds", "pendingExpiryMinutes", "backgroundActivity", "cameraFeedRunning", "simulationPaused", "aiAlerts",
  "classPassLimit", "classLimits", "maxSchoolwidePasses", "busyThresholdPct", "congestedThresholdPct", "facilityCapacity", "policies",
  "escalation", "periodRules", "gradeRules", "schedule", "general", "permissions", "privacy", "lingerMinutes", "signIn", "setupDone",
];
const ESCALATION = ["reminderBeforeMin", "overdueGraceMin", "unresolvedAfterMin", "returnConfirmMin"];
const PERIODS = ["first", "morning", "lunch", "afternoon", "passing", "dismissal"];
const ROLES = ["student", "teacher", "monitor", "admin"];
const GRADES = ["9", "10", "11", "12"];
const SETUP_MARKS = ["school", "schedule", "places", "rules", "hidden"];
const WEEKDAYS = ["1", "2", "3", "4", "5"];
const PERMISSIONS = ["teacherSetClassLimit", "teacherGrantExtensions", "teacherEndPasses", "teacherSeeOccupancy", "substituteApprove", "substituteViewHistory", "studentSelfReturn", "studentSeeOccupancy"];

/** Simulation controls: only demo schools have a simulation. */
export const SIMULATION_KEYS: (keyof Settings)[] = ["autoDecideSeconds", "backgroundActivity", "cameraFeedRunning", "simulationPaused", "aiAlerts"];

const fail = (m: string): never => {
  throw new ValidationError(m);
};
/** An object with only these fields. Anything else is refused, so a hand-made request can't store extra data. */
const obj = (v: unknown, name: string, allowed: readonly string[]): Record<string, unknown> => {
  if (!isObj(v)) return fail(`${name} must be an object`);
  for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`Unknown field in ${name}: ${k.slice(0, 60)}`);
  return v;
};

export function checkPatchKeys(patch: Record<string, unknown>) {
  for (const k of Object.keys(patch)) if (!SETTINGS_KEYS.includes(k as keyof Settings)) fail(`Unknown setting: ${k}`);
}

export function validatePolicy(p: unknown, name: string) {
  const o = obj(p, name, ["timeLimitMin", "maxConcurrent", "approval", "status", "statusReason", "statusUntil", "enabled", "name", "location"]);
  num(o, "timeLimitMin", { min: 1, max: 120 });
  num(o, "maxConcurrent", { min: 0, max: 200, int: true });
  oneOf(o, "approval", ["teacher", "auto"] as const);
  oneOf(o, "status", ["available", "unavailable", "closed"] as const);
  str(o, "statusReason", { max: 200, optional: true });
  num(o, "statusUntil", { min: 0, optional: true });
  bool(o, "enabled", false);
  str(o, "name", { max: 80, optional: true });
  str(o, "location", { max: 80, optional: true });
}

export function validateSettings(input: unknown): Settings {
  const s = obj(input, "settings", SETTINGS_KEYS);
  const aa = obj(s.autoApproval, "autoApproval", ["enabled", "whenFull", "whenSensorUnreliable", "minAccuracy", "staffCanApproveFull"]);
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
  if (!isObj(s.classLimits)) return fail("classLimits must be an object");
  for (const [k, v] of Object.entries(s.classLimits)) {
    if (!findTeacher(k)) fail("classLimits names a teacher who isn't at this school");
    num({ limit: v }, "limit", { min: 1, max: 30, int: true });
  }
  num(s, "maxSchoolwidePasses", { min: 1, max: 1000, int: true });
  const busy = num(s, "busyThresholdPct", { min: 5, max: 100 })!;
  const cong = num(s, "congestedThresholdPct", { min: 5, max: 150 })!;
  if (cong <= busy) fail("The congested level must be higher than the busy level");
  const bathrooms = FACILITIES.map((f) => f.id);
  const cap = obj(s.facilityCapacity, "facilityCapacity", bathrooms);
  for (const id of bathrooms) num(cap, id, { min: 0, max: 50, int: true });
  const places = DESTINATIONS.map((d) => d.id);
  const policies = obj(s.policies, "policies", places);
  for (const id of places) validatePolicy(policies[id], `policy ${id}`);
  const esc = obj(s.escalation, "escalation", ESCALATION);
  for (const k of ESCALATION) num(esc, k, { min: 0, max: 120 });
  const pr = obj(s.periodRules, "periodRules", PERIODS);
  for (const k of PERIODS) {
    const r = obj(pr[k], `periodRules.${k}`, ["mode", "noPassFirstMin", "noPassLastMin", "classLimit"]);
    oneOf(r, "mode", ["standard", "auto-approve", "urgent-only"] as const);
    num(r, "noPassFirstMin", { min: 0, max: 90 });
    num(r, "noPassLastMin", { min: 0, max: 90 });
    if (r.classLimit !== null) num(r, "classLimit", { min: 1, max: 30, int: true });
  }
  const gr = obj(s.gradeRules, "gradeRules", GRADES);
  for (const k of GRADES) {
    const r = obj(gr[k], `gradeRules.${k}`, ["dailyLimit", "extraMinutes", "approval"]);
    if (r.dailyLimit !== null) num(r, "dailyLimit", { min: 0, max: 30, int: true });
    num(r, "extraMinutes", { min: -30, max: 30 });
    oneOf(r, "approval", ["inherit", "auto"] as const);
  }
  const sch = obj(s.schedule, "schedule", ["schedules", "weekdays", "dismissalWindowMin"]);
  if (!Array.isArray(sch.schedules) || sch.schedules.length < 1 || sch.schedules.length > 12) fail("There must be 1 to 12 bell schedules");
  const ids = new Set<string>();
  for (const b of sch.schedules as unknown[]) {
    const bo = obj(b, "bell schedule", ["id", "name", "periods"]);
    ids.add(str(bo, "id", { max: 60 })!);
    str(bo, "name", { max: 60 });
    if (!Array.isArray(bo.periods) || bo.periods.length > 16) fail("A bell schedule can have at most 16 periods");
    for (const p of bo.periods as unknown[]) {
      const po = obj(p, "period", ["id", "label", "short", "start", "end", "kind"]);
      str(po, "id", { max: 60 });
      str(po, "label", { max: 40 });
      str(po, "short", { max: 12 });
      const start = num(po, "start", { min: 0, max: 1440 })!;
      num(po, "end", { min: start, max: 1440 });
      oneOf(po, "kind", ["class", "lunch"] as const);
    }
  }
  const wd = obj(sch.weekdays, "weekdays", WEEKDAYS);
  for (const k of WEEKDAYS) if (typeof wd[k] !== "string" || !ids.has(wd[k] as string)) fail(`Weekday ${k} must use an existing bell schedule`);
  num(sch, "dismissalWindowMin", { min: 0, max: 60 });
  const g = obj(s.general, "general", ["schoolName", "timezone", "operatingStart", "operatingEnd", "academicYear"]);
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
  const perm = obj(s.permissions, "permissions", [...PERMISSIONS, "teacherCheckAreas"]);
  bool(perm, "teacherCheckAreas"); // missing = no: schools from before it existed
  for (const k of PERMISSIONS) bool(perm, k, false);
  const pv = obj(s.privacy, "privacy", ["passRecordRetentionDays", "anonymousEventRetentionHours", "auditRetentionYears", "studentOccupancyDetail"]);
  num(pv, "passRecordRetentionDays", { min: 1, max: 3650, int: true });
  num(pv, "anonymousEventRetentionHours", { min: 1, max: 720, int: true });
  num(pv, "auditRetentionYears", { min: 1, max: 20, int: true });
  oneOf(pv, "studentOccupancyDetail", ["level", "percent"] as const);
  if (s.signIn !== undefined) {
    const si = obj(s.signIn, "signIn", ["idleMinutes", "twoStep"]);
    const idle = obj(si.idleMinutes, "idleMinutes", ROLES);
    for (const k of ROLES) num(idle, k, { min: 5, max: 720, int: true, optional: true }); // missing = the default
    oneOf(si, "twoStep", ["off", "admins", "staff"] as const);
  }
  if (s.setupDone !== undefined && !(Array.isArray(s.setupDone) && s.setupDone.length <= SETUP_MARKS.length && s.setupDone.every((x) => SETUP_MARKS.includes(x)))) fail("setupDone is not valid");
  return s as unknown as Settings;
}
