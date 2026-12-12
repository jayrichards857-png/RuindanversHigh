export type Role = "student" | "teacher" | "admin";

export type View =
  | "dashboard"
  | "request-pass"
  | "active-passes"
  | "bathroom-intelligence"
  | "analytics"
  | "preferences";

export type FloorId = 1 | 2 | 3;

export type DestinationKind = "bathroom" | "nurse" | "office" | "library";

export interface Destination {
  id: string;
  name: string;
  shortName: string;
  kind: DestinationKind;
  floor: FloorId;
  /** Room or location label shown on the pass. */
  location: string;
  /** Facility id when this destination is camera-monitored (bathrooms only). */
  facilityId?: FacilityId;
}

export interface DestinationPolicy {
  /** Pass time limit in minutes. */
  timeLimitMin: number;
  /** Max simultaneous active passes school-wide to this destination. */
  maxConcurrent: number;
}

export interface Teacher {
  id: string;
  name: string;
  /** Short form used in tight UI, e.g. "Mr. Okafor". */
  displayName: string;
  subject: string;
  room: string;
  floor: FloorId;
}

export interface Student {
  id: string;
  firstName: string;
  lastName: string;
  grade: 9 | 10 | 11 | 12;
  teacherId: string;
}

export type PassStatus =
  | "pending"
  | "active"
  | "returned"
  | "denied"
  | "expired"
  | "cancelled";

export type DecisionSource = "teacher" | "simulated-teacher" | "admin" | "system";

export interface Pass {
  id: string;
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
  /** Demo simulation: when the simulated teacher will answer (school ms). */
  autoDecideAt?: number;
  /** Background simulation: how long this simulated student will be out. */
  plannedMinutes?: number;
  /** Background simulation: what another (simulated) teacher will decide. */
  simOutcome?: "approve" | "deny";
  /** Set once the overdue event has been logged to the activity feed. */
  overdueLogged?: boolean;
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
  | "facility";

export interface ActivityEvent {
  id: string;
  at: number;
  kind: ActivityKind;
  passId?: string;
  facilityId?: FacilityId;
  text: string;
}

export type FacilityId = "bath-1" | "bath-2" | "bath-3";

export type CongestionLevel = "normal" | "busy" | "congested";

export interface CameraEvent {
  id: string;
  at: number;
  facilityId: FacilityId;
  direction: "entry" | "exit";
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

export interface FacilityState {
  id: FacilityId;
  occupancy: number;
  entriesToday: number;
  exitsToday: number;
  /** One sample per school minute since first bell. */
  history: OccupancySample[];
  /** Most recent anonymous events, newest first. */
  events: CameraEvent[];
}

export interface Settings {
  /** Seconds before the simulated teacher answers a demo request. 0 = never. */
  autoDecideSeconds: number;
  /** Minutes a request may stay pending before it expires. */
  pendingExpiryMinutes: number;
  /** Simulate other classes requesting and returning passes. */
  backgroundActivity: boolean;
  /** Run the simulated camera analytics feed. */
  cameraFeedRunning: boolean;
  /** Teacher policy: max students from one class out at once. */
  classPassLimit: number;
  /** Utilization thresholds (percent of capacity). */
  busyThresholdPct: number;
  congestedThresholdPct: number;
  /** Estimated safe occupancy per monitored facility. */
  facilityCapacity: Record<FacilityId, number>;
  policies: Record<string, DestinationPolicy>;
}

export interface DemoState {
  version: number;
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
  seq: number;
}
