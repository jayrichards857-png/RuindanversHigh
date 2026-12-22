/**
 * Turns a settings change into change-history entries.
 *
 * The entries are worked out from the settings as they were and as they are
 * now, never from text sent with the request. So the history cannot say
 * something different from what happened, and no change can leave it out: a
 * setting added later without a description here is still recorded (see OTHER).
 *
 * The server and the offline demo both use this through the reducer, and the
 * confirmation dialogs use it too, so an administrator confirms exactly what
 * will be recorded.
 */
import { WEEKDAY_LABEL, PERIOD_CATEGORY_LABEL, formatMinuteOfDay } from "./schedule";
import { FACILITIES, findTeacher } from "./school";
import { TWO_STEP_TEXT, idleText, signInRules } from "./sign-in-rules";
import type { AuditAction, AuditEntry, AutoApprovalSettings, BellPeriod, BellSchedule, GradeKey, GradeRule, PeriodCategory, PeriodRule, Permissions, Role, Settings, Weekday } from "./types";

export type HistoryEntry = Omit<AuditEntry, "id" | "at" | "actor" | "actorRole" | "actorId">;

export const PERMISSION_GROUPS: { title: "Teachers" | "Substitutes" | "Students"; items: { key: keyof Permissions; label: string; description: string }[] }[] = [
  {
    title: "Teachers",
    items: [
      { key: "teacherSetClassLimit", label: "Set their class limit", description: "Change how many students from their class can be out at once." },
      { key: "teacherGrantExtensions", label: "Extend passes", description: "Add time to an active pass." },
      { key: "teacherEndPasses", label: "End passes", description: "End a student's active pass from the classroom." },
      { key: "teacherSeeOccupancy", label: "See bathroom occupancy", description: "Show anonymous occupancy numbers, not just availability." },
      { key: "teacherCheckAreas", label: "Mark places as checked and empty", description: "After going there and looking. Administrators and hall monitors always can." },
    ],
  },
  {
    title: "Substitutes",
    items: [
      { key: "substituteApprove", label: "Approve requests", description: "When off, requests during coverage wait for an administrator." },
      { key: "substituteViewHistory", label: "See class pass history", description: "Earlier passes for the covered class." },
    ],
  },
  {
    title: "Students",
    items: [
      { key: "studentSelfReturn", label: "End their own pass", description: "Students tap “I'm back”; the teacher confirms the return." },
      { key: "studentSeeOccupancy", label: "See how busy places are", description: "Show availability levels on the request screen." },
    ],
  },
];

/** True when two settings values mean the same thing, whatever order their fields are in. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

const auto = (a: AutoApprovalSettings) =>
  `${a.enabled ? "On" : "Off, every bathroom request goes to a teacher"}; when full: ${a.whenFull === "wait" ? "student waits" : "teacher decides"}; sensor unsure: ${a.whenSensorUnreliable === "teacher" ? "teacher decides" : "pass limits only"}; needs ${a.minAccuracy} accuracy; staff ${a.staffCanApproveFull ? "can" : "cannot"} approve when full`;
const period = (r: PeriodRule) =>
  `${r.mode}${r.noPassFirstMin ? `, first ${r.noPassFirstMin}m` : ""}${r.noPassLastMin ? `, last ${r.noPassLastMin}m` : ""}${r.classLimit != null ? `, class ${r.classLimit}` : ""}`;
const grade = (r: GradeRule) => `${r.dailyLimit ?? "no"} daily, ${r.extraMinutes >= 0 ? "+" : ""}${r.extraMinutes} min, ${r.approval}`;
const bell = (p: BellPeriod) => `${p.label}${p.short && p.short !== p.label ? ` (${p.short})` : ""} ${formatMinuteOfDay(p.start)}–${formatMinuteOfDay(p.end)}${p.kind === "lunch" ? ", lunch" : ""}`;
/** A bell schedule in words. With `other`, only the name and periods that differ from it. */
const bells = (s: BellSchedule, other?: BellSchedule) => {
  const periods = s.periods.filter((p) => !other?.periods.some((x) => same(x, p))).sort((a, b) => a.start - b.start);
  return [...(other && other.name !== s.name ? [`named “${s.name}”`] : []), ...periods.map(bell)].join("; ");
};

/** Two values described field by field, keeping only the fields that differ. */
function fields<T>(a: T, b: T, describe: [keyof T, (v: T) => string][]): [string, string] {
  const changed = describe.filter(([k]) => !same(a[k], b[k]));
  return [changed.map(([, f]) => f(a)).join("; "), changed.map(([, f]) => f(b)).join("; ")];
}

/** What changed between two versions of a school's settings, one entry per setting. Pass rules per place (`policies`) are recorded by UPDATE_POLICY. */
export function describeSettingsChange(prev: Settings, next: Settings): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const add = (action: AuditAction, target: string, before: string, after: string) => {
    if (!before && !after) return;
    // The text can be the same when only a detail it leaves out changed. Say so rather than show "A → A".
    out.push({ action, target, prev: before || "—", next: before === after ? `${after} (details changed)` : after || "—" });
  };
  const onOff = (v: boolean) => (v ? "On" : "Off");
  const running = (v: boolean) => (v ? "Running" : "Paused");

  type Key = keyof Settings;
  const DESCRIBED: Partial<Record<Key, () => void>> = {
    autoApproval: () => add("settings.changed", "Automatic bathroom approval", auto(prev.autoApproval), auto(next.autoApproval)),
    pendingExpiryMinutes: () => add("policy.changed", "Request expiration", `${prev.pendingExpiryMinutes} min`, `${next.pendingExpiryMinutes} min`),
    maxSchoolwidePasses: () => add("policy.changed", "Passes at once, whole school", `${prev.maxSchoolwidePasses}`, `${next.maxSchoolwidePasses}`),
    classPassLimit: () => add("policy.changed", "Default class limit", `${prev.classPassLimit} at once`, `${next.classPassLimit} at once`),
    escalation: () =>
      add("policy.changed", "Follow-up alert timing", ...fields(prev.escalation, next.escalation, [
        ["reminderBeforeMin", (x) => `reminder ${x.reminderBeforeMin} min before`],
        ["overdueGraceMin", (x) => `grace ${x.overdueGraceMin} min`],
        ["unresolvedAfterMin", (x) => `administrators alerted ${x.unresolvedAfterMin} min after`],
        ["returnConfirmMin", (x) => `return confirmation ${x.returnConfirmMin} min`],
      ])),
    classLimits: () => {
      const text = (s: Settings, id: string) => (s.classLimits[id] === undefined ? `School default (${s.classPassLimit})` : `${s.classLimits[id]} at once`);
      for (const id of new Set([...Object.keys(prev.classLimits), ...Object.keys(next.classLimits)])) {
        if (prev.classLimits[id] !== next.classLimits[id]) add("policy.changed", `${findTeacher(id)?.room ?? id} class limit`, text(prev, id), text(next, id));
      }
    },
    periodRules: () => {
      for (const k of Object.keys(next.periodRules) as PeriodCategory[]) {
        if (!same(prev.periodRules[k], next.periodRules[k])) add("policy.changed", `Period rules: ${PERIOD_CATEGORY_LABEL[k] ?? k}`, period(prev.periodRules[k]), period(next.periodRules[k]));
      }
    },
    gradeRules: () => {
      for (const k of Object.keys(next.gradeRules) as GradeKey[]) {
        if (!same(prev.gradeRules[k], next.gradeRules[k])) add("policy.changed", `Grade ${k} rules`, grade(prev.gradeRules[k]), grade(next.gradeRules[k]));
      }
    },
    facilityCapacity: () => {
      for (const f of FACILITIES) {
        if (prev.facilityCapacity[f.id] !== next.facilityCapacity[f.id]) add("settings.changed", `${f.name} capacity`, `${prev.facilityCapacity[f.id]} people`, `${next.facilityCapacity[f.id]} people`);
      }
    },
    busyThresholdPct: () => add("settings.changed", "Busy threshold", `${prev.busyThresholdPct}%`, `${next.busyThresholdPct}%`),
    congestedThresholdPct: () => add("settings.changed", "Congested threshold", `${prev.congestedThresholdPct}%`, `${next.congestedThresholdPct}%`),
    schedule: () => {
      const [a, b] = [prev.schedule, next.schedule];
      for (const s of b.schedules) {
        const old = a.schedules.find((x) => x.id === s.id);
        if (!same(old, s)) add("schedule.changed", `Bell schedule: ${s.name}`, old ? bells(old, s) : "", bells(s, old));
      }
      for (const s of a.schedules) if (!b.schedules.some((x) => x.id === s.id)) add("schedule.changed", `Bell schedule: ${s.name}`, bells(s), "Deleted");
      const name = (sched: typeof a, id: string) => sched.schedules.find((x) => x.id === id)?.name ?? "—";
      const days = (Object.keys(b.weekdays) as Weekday[]).filter((w) => a.weekdays[w] !== b.weekdays[w]);
      const text = (x: typeof a) => days.map((w) => `${WEEKDAY_LABEL[w].slice(0, 3)} ${name(x, x.weekdays[w])}`).join(", ");
      if (days.length) add("schedule.changed", "Weekday schedule assignment", text(a), text(b));
      if (a.dismissalWindowMin !== b.dismissalWindowMin) add("schedule.changed", "Dismissal window", `${a.dismissalWindowMin} min`, `${b.dismissalWindowMin} min`);
    },
    general: () => {
      const hours = (x: Settings["general"]) => `open ${formatMinuteOfDay(x.operatingStart)}–${formatMinuteOfDay(x.operatingEnd)}`;
      const hoursKey = prev.general.operatingStart !== next.general.operatingStart ? "operatingStart" : "operatingEnd";
      add("settings.changed", "School information", ...fields(prev.general, next.general, [
        ["schoolName", (x) => x.schoolName],
        ["timezone", (x) => x.timezone],
        [hoursKey, hours],
        ["academicYear", (x) => x.academicYear],
      ]));
    },
    permissions: () => {
      const text = (v: boolean | undefined) => (v ? "Allowed" : "Not allowed");
      for (const g of PERMISSION_GROUPS) {
        for (const { key, label } of g.items) if ((prev.permissions[key] ?? false) !== (next.permissions[key] ?? false)) add("permissions.changed", `${g.title}: ${label}`, text(prev.permissions[key]), text(next.permissions[key]));
      }
    },
    privacy: () => {
      add("settings.changed", "Data retention", ...fields(prev.privacy, next.privacy, [
        ["passRecordRetentionDays", (x) => `pass records ${x.passRecordRetentionDays} days`],
        ["anonymousEventRetentionHours", (x) => `anonymous events ${x.anonymousEventRetentionHours} hours`],
        ["auditRetentionYears", (x) => `change history ${x.auditRetentionYears} years`],
      ]));
      add("settings.changed", "Student occupancy detail", ...fields(prev.privacy, next.privacy, [["studentOccupancyDetail", (x) => (x.studentOccupancyDetail === "level" ? "Level only" : "Percent")]]));
    },
    signIn: () => {
      const [a, b] = [signInRules(prev.signIn), signInRules(next.signIn)];
      const who = { student: "students", teacher: "teachers", monitor: "hall monitors", admin: "administrators" };
      for (const r of Object.keys(who) as Role[]) if (a.idleMinutes[r] !== b.idleMinutes[r]) add("settings.changed", `Sign out ${who[r]} after no activity`, idleText(a.idleMinutes[r]), idleText(b.idleMinutes[r]));
      if (a.twoStep !== b.twoStep) add("settings.changed", "Two-step sign-in", TWO_STEP_TEXT[a.twoStep], TWO_STEP_TEXT[b.twoStep]);
    },
    setupDone: () => {
      const text = (x: Settings) => x.setupDone?.map((k) => ({ school: "school information checked", schedule: "bell schedule checked", places: "places checked", rules: "pass rules checked", hidden: "list put away" })[k]).join(", ") || "Nothing checked yet";
      add("settings.changed", "Setup list", text(prev), text(next));
    },
    lingerMinutes: () => add("settings.changed", "Hallway lingering limit", `${prev.lingerMinutes ?? 5} minutes`, `${next.lingerMinutes ?? 5} minutes`),
    // Demo schools only
    autoDecideSeconds: () => add("settings.changed", "Simulated teacher response", `${prev.autoDecideSeconds || "Off"}`, `${next.autoDecideSeconds || "Off"}`),
    backgroundActivity: () => add("settings.changed", "Background school activity", onOff(prev.backgroundActivity), onOff(next.backgroundActivity)),
    cameraFeedRunning: () => add("settings.changed", "Simulated doorway sensors", running(prev.cameraFeedRunning), running(next.cameraFeedRunning)),
    simulationPaused: () => add("settings.changed", "Demo simulation", running(!prev.simulationPaused), running(!next.simulationPaused)),
    aiAlerts: () => add("settings.changed", "Simulated AI alerts", onOff(prev.aiAlerts), onOff(next.aiAlerts)),
  };

  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<Key>) {
    if (key === "policies" || same(prev[key], next[key])) continue;
    const before = out.length;
    DESCRIBED[key]?.();
    // OTHER: something changed that nothing above describes. Record it anyway.
    if (out.length === before) add("settings.changed", `Setting: ${key}`, JSON.stringify(prev[key] ?? null).slice(0, 200), JSON.stringify(next[key] ?? null).slice(0, 200));
  }
  return out;
}
