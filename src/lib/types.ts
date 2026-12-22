export type Role = "student" | "teacher" | "monitor" | "admin";

export type View =
  // student
  | "dashboard"
  | "request-pass"
  | "pass-history"
  | "guidelines"
  // teacher
  | "active-passes"
  | "attention"
  | "my-class"
  // administrator
  | "alerts"
  | "announcements"
  | "building"
  | "bathroom-intelligence"
  | "hallways"
  | "cameras"
  | "secure"
  | "people"
  | "chat"
  | "analytics"
  | "policies"
  | "audit-log"
  | "advanced"
  // everyone
  | "preferences";

/** A floor's number at its school. Floors, bathrooms and areas are set up per school (lib/building.ts). */
export type FloorId = number;

/**
 * A simulated hallway camera's watch area: a public hallway or the space under
 * or beside a stairwell. Never a bathroom interior or any other private space.
 */
export interface WatchZone {
  id: string;
  floor: FloorId;
  /** Main hallway, the space under or beside a stairwell, or a quiet back hallway (dead end, side exit). */
  kind: "hallway" | "stairwell" | "back-hallway";
  /** Short name, e.g. "Under the east stairwell". */
  name: string;
  /** Used in sentences: "2 people have stayed {area}", e.g. "under the east stairwell". */
  area: string;
  /** Where the camera points. */
  view: string;
  /** The area it watches (lib/building.ts). */
  areaId: string;
}

/**
 * One anonymous figure in a watch area. The id is a throwaway track number
 * that exists only while the figure is in view; it is never linked to a
 * person, a pass or a face. Times are school ms.
 */
export interface ZonePerson {
  id: string;
  since: number;
  leaveAt: number;
  /** Horizontal position (0–1). Walkers move across; others stay put. */
  x: number;
  y: number;
  still: boolean;
  dir: 1 | -1;
}

export interface ZoneState {
  id: string;
  people: ZonePerson[];
  /** School ms the counts were last updated (frozen while the feed is paused). */
  asOf: number;
  /** People who came into view per minute, last 30 minutes. */
  crossings: { t: number; n: number }[];
  seq: number;
}

export type DestinationKind = "bathroom" | "nurse" | "office" | "library" | "counseling";

export interface Destination {
  id: string;
  name: string;
  shortName: string;
  kind: DestinationKind;
  floor: FloorId;
  /** Room or location label shown on the pass. */
  location: string;
  /** Bathrooms only. */
  gender?: "boys" | "girls" | "neutral";
  /** Facility id when this destination has a simulated entrance counter (bathrooms only). */
  facilityId?: FacilityId;
}

/** Operational state an administrator sets. "At capacity" is derived, never stored. */
export type DestinationStatus = "available" | "unavailable" | "closed";

/** Who approves a request to this destination under normal conditions. */
export type ApprovalMode = "teacher" | "auto";

export interface DestinationPolicy {
  /** Pass time limit in minutes. */
  timeLimitMin: number;
  /** Max simultaneous active passes school-wide to this destination. */
  maxConcurrent: number;
  approval: ApprovalMode;
  status: DestinationStatus;
  statusReason?: string;
  /** School-clock ms when a temporary closure ends automatically. */
  statusUntil?: number;
  /** Offered to students at this school. */
  enabled: boolean;
  /** Display-name override set in Building management. */
  name?: string;
  /** The same for where it is, e.g. "East hall, near Room 112". */
  location?: string;
}

export interface Teacher {
  id: string;
  name: string;
  /** Short form used in tight UI, e.g. "Mr. Okafor". */
  displayName: string;
  subject: string;
  room: string;
  floor: FloorId;
  /** No longer at the school. Kept so older passes still show their name. */
  left?: boolean;
}

export interface Student {
  id: string;
  firstName: string;
  lastName: string;
  grade: 9 | 10 | 11 | 12;
  /** Homeroom. Empty when the school hasn't set one: the student then says whose class they are in. */
  teacherId: string;
  /** No longer at the school. */
  left?: boolean;
  /** Simulation only: restrooms this fictional student uses. */
  restroom?: "boys" | "girls" | "neutral";
}

export type PassStatus = "pending" | "active" | "returned" | "denied" | "expired" | "cancelled";

export type DecisionSource = "teacher" | "simulated-teacher" | "admin" | "system" | "policy";

/** Neutral operational escalation stages. Elapsed time never implies misconduct. */
export type EscalationStage = "active" | "approaching" | "overdue" | "unresolved";

export interface PassEscalation {
  stage: EscalationStage;
  approachingAt?: number;
  overdueAt?: number;
  unresolvedAt?: number;
  /** Staff paused escalation (e.g. the student is known to be with the nurse). */
  hold?: { at: number; by: string; reason: string };
}

export interface Pass {
  id: string;
  /** Empty once a bathroom pass is over and nobody needs to know whose it was (lib/bathroom-privacy.ts). */
  studentId: string;
  teacherId: string;
  destinationId: string;
  reason: string;
  note?: string;
  status: PassStatus;
  /** School-clock epoch ms. */
  requestedAt: number;
  decidedAt?: number;
  decidedBy?: DecisionSource;
  /** Person who decided, e.g. "Mr. Okafor" or "Ms. Diaz (substitute)". */
  decidedByName?: string;
  denialReason?: string;
  startedAt?: number;
  endedAt?: number;
  /** Who ended the pass: the student tapping "I'm back", or staff. */
  endedBy?: "student" | "teacher" | "admin";
  /**
   * A pass the student ended themself is "unverified" until the teacher
   * confirms the student is back in the room. Staff-ended passes are verified.
   */
  returnVerified?: boolean;
  confirmedAt?: number;
  confirmedBy?: string;
  /** Time limit fixed when the pass started (policy engine result plus extensions). */
  limitMin?: number;
  /** Which policy layer controlled this pass when it was decided. */
  policySource?: string;
  /** Urgent health or safety request: never blocked by ordinary limits. */
  urgent?: boolean;
  /** Issued under an approved accommodation. */
  accommodation?: boolean;
  /** Teacher asked the student for more information before deciding. */
  info?: { question: string; askedAt: number; askedBy: string; answer?: string; answeredAt?: number };
  extensions?: { at: number; by: string; minutes: number }[];
  escalation?: PassEscalation;
  /** Substitute supervising the class when the request was made or decided. */
  coveredBy?: string;
  /** Demo simulation: when the simulated teacher will answer (school ms). */
  autoDecideAt?: number;
  /** Background simulation: how long this simulated student will be out. */
  plannedMinutes?: number;
  /** Background simulation: what another (simulated) teacher will decide. */
  simOutcome?: "approve" | "deny";
  /** Background simulation: when a simulated student answers an info request. */
  autoAnswerAt?: number;
  /** Set once the overdue event has been logged to the activity feed. */
  overdueLogged?: boolean;
  /** Why an automatic bathroom approval was made or why the request went to a teacher instead. */
  autoNote?: string;
}

export type ActivityKind =
  | "requested"
  | "approved"
  | "denied"
  | "expired"
  | "cancelled"
  | "returned"
  | "ended"
  | "verified"
  | "overdue"
  | "facility"
  | "admin"
  | "escalation";

export interface ActivityEvent {
  id: string;
  at: number;
  kind: ActivityKind;
  passId?: string;
  facilityId?: FacilityId;
  text: string;
}

/** A bathroom whose doorway can have a counter. The same id as its destination. */
export type FacilityId = string;

export type CongestionLevel = "normal" | "busy" | "congested";

/** One anonymous crossing at a doorway counter, or a count set by staff. */
export interface CountEvent {
  id: string;
  at: number;
  facilityId: FacilityId;
  direction: "entry" | "exit" | "correction";
  /** Estimated occupancy immediately after this event. */
  occupancyAfter: number;
}

export interface OccupancySample {
  /** School-clock ms, start of the minute. */
  t: number;
  occupancy: number;
  entries: number;
  exits: number;
  /** Typical occupancy for this minute of the school day (model baseline). */
  baseline: number;
}

export type ConfidenceLevel = "high" | "medium" | "low" | "insufficient";

export interface FacilityState {
  id: FacilityId;
  occupancy: number;
  entriesToday: number;
  exitsToday: number;
  /** One sample per school minute since first bell. */
  history: OccupancySample[];
  /** Most recent anonymous events, newest first. */
  events: CountEvent[];
  /**
   * Reconciliation: count adjustments the estimator had to make because the
   * raw entry/exit counts became impossible (below zero or above capacity).
   */
  discrepancy: number;
  /** Number of impossible-count adjustments since the last correction. */
  adjustments: number;
  /** School ms of the most recent impossible-count adjustment. */
  lastAdjustmentAt?: number;
  /** School ms of the last manual correction by staff. */
  lastCorrectionAt?: number;
  /** School ms when the simulated feed was last paused (insufficient data). */
  pausedSince?: number;
  /** Which counting day these numbers belong to (lib/schedule.ts), and when it began. Real schools only. */
  day?: string;
  dayBegan?: number;
  /** School ms of the last crossing that came in. Later than its own time when a sensor was behind. */
  seenAt?: number;
  /** How the doorway sensor itself is doing. Worked out for each view, never stored. */
  feed?: SensorFeed;
}

/**
 * healthy: it says it is working, so quiet means quiet.
 * catching-up: working, but still sending what it counted while offline.
 * offline: it used to report and stopped.
 * unknown: it never says how it is, so quiet and broken look the same.
 * none: this bathroom has no counter.
 */
export type SensorFeed = "healthy" | "catching-up" | "offline" | "unknown" | "none";

export type Reliability = "high" | "medium" | "low";

/* ---------------------------- Alerts & audit ---------------------------- */

export type AlertType =
  | "capacity"
  | "closure"
  | "pass-approaching"
  | "pass-overdue"
  | "pass-unresolved"
  | "return-unconfirmed"
  | "occupancy-unreliable"
  | "sensor-offline"
  | "camera-problem"
  | "area-crowded"
  | "feed-paused"
  | "bathroom-activity"
  | "hallway-activity"
  | "movement-pattern"
  | "pass-demand"
  | "pass-discrepancy"
  | "area-lingering"
  | "staff-report";

/** Where an alert's information comes from. Anonymous sources never name a student. */
export type AlertSource = "pass-records" | "anonymous-sensors" | "pass-requests" | "staff" | "system";

export type AlertStatus = "open" | "acknowledged" | "resolved";
export type AlertSeverity = "info" | "warning" | "critical";

export interface AlertEvent {
  at: number;
  by: string;
  action: string;
  note?: string;
}

export interface OpsAlert {
  id: string;
  /** Deduplication key, e.g. "pass:P-1004" or "capacity:bath-2". */
  key: string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  detail: string;
  createdAt: number;
  updatedAt: number;
  status: AlertStatus;
  /** "class" alerts are visible to that class's teacher; all alerts are visible to administrators. */
  scope: "class" | "admin";
  passId?: string;
  teacherId?: string;
  destinationId?: string;
  facilityId?: FacilityId;
  assignee?: string;
  resolutionNote?: string;
  /** Why this alert appeared, in plain language. */
  why?: string;
  source?: AlertSource;
  /** Simulated sensor zone for anonymous hallway alerts. */
  sensorId?: string;
  /** Hallway camera watch area for anonymous lingering alerts. */
  zoneId?: string;
  /** Account that sent a staff report. Only administrators receive it. */
  reportedBy?: string;
  history: AlertEvent[];
}

/* ------------------------------ Teacher Chat ----------------------------- */

export interface ChatMessage {
  id: string;
  at: number;
  author: string;
  /** Short role line, e.g. "Biology" or "Assistant Principal". */
  authorRole: string;
  text: string;
  /** True when sent by the simulation rather than the person testing the demo. */
  simulated?: boolean;
}

export type AuditAction =
  | "pass.approved"
  | "pass.denied"
  | "pass.override"
  | "pass.ended"
  | "pass.extended"
  | "pass.info-requested"
  | "pass.return-confirmed"
  | "escalation.hold"
  | "policy.changed"
  | "destination.status"
  | "destination.updated"
  | "occupancy.corrected"
  | "coverage.changed"
  | "schedule.changed"
  | "settings.changed"
  | "permissions.changed"
  | "announcement.published"
  | "announcement.withdrawn"
  | "exception.created"
  | "exception.revoked"
  | "alert.updated"
  | "secure.started"
  | "secure.ended"
  | "area.checked"
  | "area.someone"
  | "building.changed";

export interface AuditEntry {
  id: string;
  at: number;
  actor: string;
  actorRole: string;
  /** Account that did it. Set by the server from the session; missing in the offline demo and for automatic events. */
  actorId?: string;
  action: AuditAction;
  /** Human-readable affected record, e.g. "Pass P-1012 · Maya Chen". */
  target: string;
  destinationId?: string;
  studentId?: string;
  prev?: string;
  next?: string;
  reason?: string;
}

/* ----------------------------- Announcements ---------------------------- */

export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: "everyone" | "students" | "staff";
  severity: "info" | "warning" | "critical";
  destinationId?: string;
  createdAt: number;
  expiresAt: number;
  createdBy: string;
  withdrawnAt?: number;
  withdrawnBy?: string;
}

/* ------------------------------- Policies ------------------------------- */

export type PeriodCategory = "first" | "morning" | "lunch" | "afternoon" | "passing" | "dismissal";

export interface PeriodRule {
  mode: "standard" | "auto-approve" | "urgent-only";
  /** No routine passes in the first N minutes of a class. */
  noPassFirstMin: number;
  /** No routine passes in the last N minutes of a class. */
  noPassLastMin: number;
  /** Students out at once per class during this period; null inherits the class limit. */
  classLimit: number | null;
}

export type GradeKey = "9" | "10" | "11" | "12";

export interface GradeRule {
  /** Routine passes per day; null means no grade-level limit. */
  dailyLimit: number | null;
  /** Minutes added to (or removed from) every destination's time limit. */
  extraMinutes: number;
  approval: "inherit" | "auto";
}

export type ExceptionKind = "accommodation" | "extended-time" | "limit-exempt" | "auto-approve" | "daily-limit";

export interface StudentException {
  id: string;
  studentId: string;
  kind: ExceptionKind;
  extraMinutes?: number;
  dailyLimit?: number;
  reason: string;
  authorizedBy: string;
  effectiveFrom: number;
  expiresAt?: number;
  reviewAt?: number;
  createdAt: number;
  revokedAt?: number;
  revokedBy?: string;
  history: { at: number; by: string; action: string; note?: string }[];
}

export interface EscalationSettings {
  /** Reminder this many minutes before the time limit. */
  reminderBeforeMin: number;
  /** Grace minutes after the time limit before a pass counts as overdue. */
  overdueGraceMin: number;
  /** Minutes past the time limit before an overdue pass escalates as unresolved. */
  unresolvedAfterMin: number;
  /** Minutes a self-reported return may wait for teacher confirmation before alerting. */
  returnConfirmMin: number;
}

/* ------------------------------- Schedule ------------------------------- */

export interface BellPeriod {
  id: string;
  label: string;
  short: string;
  /** Minutes after midnight. */
  start: number;
  end: number;
  kind: "class" | "lunch";
}

export interface BellSchedule {
  id: string;
  name: string;
  periods: BellPeriod[];
}

export type Weekday = "1" | "2" | "3" | "4" | "5";

export interface ScheduleSettings {
  schedules: BellSchedule[];
  weekdays: Record<Weekday, string>;
  /** Final minutes of the last period treated as the dismissal window. */
  dismissalWindowMin: number;
}

/* -------------------------- Settings categories ------------------------- */

export interface GeneralSettings {
  schoolName: string;
  timezone: string;
  /** Minutes after midnight. */
  operatingStart: number;
  operatingEnd: number;
  academicYear: string;
}

export interface Permissions {
  teacherSetClassLimit: boolean;
  teacherGrantExtensions: boolean;
  teacherEndPasses: boolean;
  teacherSeeOccupancy: boolean;
  substituteApprove: boolean;
  substituteViewHistory: boolean;
  studentSelfReturn: boolean;
  studentSeeOccupancy: boolean;
  /** Teachers may mark a place verified empty after looking. Administrators and hall monitors always may. Missing = no. */
  teacherCheckAreas?: boolean;
}

export interface PrivacySettings {
  passRecordRetentionDays: number;
  anonymousEventRetentionHours: number;
  auditRetentionYears: number;
  /** How much occupancy detail students see. */
  studentOccupancyDetail: "level" | "percent";
}

/** Occupancy-based automatic approval for bathroom requests. */
export interface AutoApprovalSettings {
  /** Approve eligible bathroom requests automatically when the bathroom has room. */
  enabled: boolean;
  /** When the bathroom is at its occupancy limit: send the request to the teacher, or ask the student to wait. */
  whenFull: "teacher" | "wait";
  /** When occupancy data is missing or unreliable: send to the teacher, or decide from pass counts only. */
  whenSensorUnreliable: "teacher" | "passes-only";
  /** Lowest sensor accuracy trusted for an automatic approval. */
  minAccuracy: "high" | "medium";
  /** Staff may still approve a request to a full bathroom (recorded in the change history). */
  staffCanApproveFull: boolean;
}

export interface Settings {
  autoApproval: AutoApprovalSettings;
  /** Seconds before the simulated teacher answers a demo request. 0 = never. */
  autoDecideSeconds: number;
  /** Minutes a request may stay pending before it expires. */
  pendingExpiryMinutes: number;
  /** Simulate other classes requesting and returning passes. */
  backgroundActivity: boolean;
  /** Run the simulated camera analytics feed. */
  cameraFeedRunning: boolean;
  /** Pauses all simulated activity: background passes, AI alerts, chat and camera feeds. */
  simulationPaused: boolean;
  /** Generate simulated AI movement alerts. */
  aiAlerts: boolean;
  /**
   * Minutes an anonymous person may stay in a hallway camera's watch area
   * during class before staff are asked to take a look. Missing = 5.
   */
  lingerMinutes?: number;
  /** School default: max students from one class out at once. */
  classPassLimit: number;
  /** Per-class overrides set by teachers where permitted. */
  classLimits: Record<string, number>;
  /** Max simultaneous active passes across the whole school. */
  maxSchoolwidePasses: number;
  /** Utilization thresholds (percent of capacity). */
  busyThresholdPct: number;
  congestedThresholdPct: number;
  /** Estimated safe occupancy per monitored facility. */
  facilityCapacity: Record<FacilityId, number>;
  policies: Record<string, DestinationPolicy>;
  escalation: EscalationSettings;
  periodRules: Record<PeriodCategory, PeriodRule>;
  gradeRules: Record<GradeKey, GradeRule>;
  schedule: ScheduleSettings;
  general: GeneralSettings;
  permissions: Permissions;
  privacy: PrivacySettings;
  /** Missing = the defaults in lib/sign-in-rules.ts. Real schools only. */
  signIn?: SignInRules;
  /** What a new school has ticked off on its setup list. "hidden" = the list was put away. Real schools only. */
  setupDone?: SetupMark[];
}

export type SetupMark = "school" | "schedule" | "places" | "rules" | "hidden";

export interface SignInRules {
  idleMinutes: Record<Role, number>;
  /** Who must use two-step sign-in. */
  twoStep: "off" | "admins" | "staff";
}

export interface Coverage {
  teacherId: string;
  substitute: string;
  since: number;
  assignedBy: string;
  reason: string;
}

/** Emergency Secure Mode is on. An administrator starts and ends it. Nothing else can. */
export interface SecureMode {
  since: number;
  by: string;
  /** A practice. Everything works the same, and every screen says it is a drill. */
  drill: boolean;
  note?: string;
}

/** A named member of staff went somewhere, looked and found nobody. */
export interface AreaCheck {
  at: number;
  by: string;
  role: string;
  /** Why it no longer counts. */
  ended?: { at: number; why: string; by: string; someone?: boolean };
}

export interface DemoState {
  version: number;
  /** Multi-school foundation: every record in this state belongs to this school. */
  schoolId: string;
  /** Changes on every reset; used to rebuild simulations. */
  sessionId: string;
  /** School-clock ms when this demo session began. */
  sessionStart: number;
  /** "role:view" keys the tester has opened, for the demo guide. */
  visited: string[];
  role: Role;
  /** Offset added to Date.now() to get simulated school-clock time. */
  clockOffset: number;
  /** School-clock ms of the first bell for the simulated day. */
  dayStart: number;
  passes: Pass[];
  activity: ActivityEvent[];
  settings: Settings;
  alerts: OpsAlert[];
  audit: AuditEntry[];
  announcements: Announcement[];
  exceptions: StudentException[];
  coverage: Coverage[];
  /** Notification ids each role has marked read. */
  notifRead: Record<Role, string[]>;
  /** Shared staff chat (teachers and administrators). */
  chat: ChatMessage[];
  /** School ms each staff role last read the chat. */
  chatReadAt: Record<"teacher" | "admin", number>;
  /** Missing = off. */
  secure?: SecureMode;
  /** The last check of each area or bathroom, by id. */
  checks?: Record<string, AreaCheck>;
  /** Passes of today that a screen no longer shows by name, per student. For daily limits. Never stored (lib/bathroom-privacy.ts). */
  hiddenToday?: Record<string, number>;
  seq: number;
}
