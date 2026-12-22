/**
 * Who can get in, and who tried: invitations, members, device keys and
 * sign-ins of real schools. Separate from the change history (passes and
 * settings), because these events happen outside a school's shared records and
 * must be kept even when the request that caused them fails.
 *
 * Append-only: the database refuses edits and early deletion (db/migrations/0001_initial.sql).
 * Kept as long as the school keeps its change history.
 *
 * Never write a password, a token, a full network address, or text someone
 * typed that did not match an account (people type passwords in the wrong box).
 */
import type { Role } from "@/lib/types";
import type { Session } from "./auth";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { networkOf } from "./network";

/** The actor for things done with the command line on the server itself. */
export const SERVER_COMMAND = "RealPass server command";

export const ROLE_NAME: Record<Role, string> = { student: "Student", teacher: "Teacher", monitor: "Hall monitor", admin: "Administrator" };

export type AccessEventType =
  | "school.created"
  | "invitation.created"
  | "invitation.revoked"
  | "member.joined"
  | "member.added"
  | "member.changed"
  | "member.removed"
  | "device.created"
  | "device.revoked"
  | "device.key"
  | "device.mode"
  | "device.connected"
  | "cameras.found"
  | "cameras.confirmed"
  | "cameras.changed"
  | "sign-in.succeeded"
  | "sign-in.failed"
  | "sign-in.blocked"
  | "password.changed"
  | "password.reset-link"
  | "password.reset"
  | "account.linked"
  | "connection.on"
  | "connection.changed"
  | "connection.off"
  | "two-step.on"
  | "two-step.off"
  | "two-step.recovery-used"
  | "sessions.ended"
  | "records.exported"
  | "records.erased"
  | "sign-out";

export interface AccessEvent {
  id: number;
  at: number;
  type: AccessEventType;
  /** The signed-in person who did it, or a description when nobody was signed in. */
  actor: string;
  /** Who or what it was done to. */
  target: string;
  detail: string | null;
  /** The network it came from, without the part that points at one device. */
  network: string | null;
}

export async function recordAccess(t: Tx, type: AccessEventType, e: { actor: string; target: string; detail?: string; address?: string }) {
  await t.run("INSERT INTO access_events (school_id, at, type, actor, target, detail, network) VALUES ($1, $2, $3, $4, $5, $6, $7)", [t.schoolId, Date.now(), type, e.actor, e.target, e.detail ?? null, e.address ? networkOf(e.address) : null]);
}

/** Records a wrong password for an account that exists. `blocked` when it was the last try allowed for now. */
export async function recordFailedSignIn(db: Db, schoolId: string, user: { name: string; email: string }, blocked: boolean, address: string, what = "Wrong password") {
  await inSchool(db, schoolId, async (t) => {
    const entry = { actor: "Someone not signed in", target: user.name, address };
    await recordAccess(t, "sign-in.failed", { ...entry, detail: `${what} (${user.email})` });
    if (blocked) await recordAccess(t, "sign-in.blocked", { ...entry, detail: "Too many wrong tries. No more for up to 15 minutes." });
  });
}

export const LOG_PAGE = 100;

/** Newest first. `before` is the id of the last event already shown. */
export async function listAccess(db: Db, session: Session, before?: number): Promise<{ events: AccessEvent[]; more: boolean }> {
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can see this.");
  const rows = await inSchool(db, session.schoolId, (t) =>
    t.all<AccessEvent>("SELECT id, at, type, actor, target, detail, network FROM access_events WHERE school_id = $1 AND id < $2 ORDER BY id DESC LIMIT $3", [session.schoolId, before ?? Number.MAX_SAFE_INTEGER, LOG_PAGE + 1]),
  );
  return { events: rows.slice(0, LOG_PAGE), more: rows.length > LOG_PAGE };
}
