/**
 * Who can get in, and who tried: invitations, members, device keys and
 * sign-ins of real schools. Separate from the change history (passes and
 * settings), because these events happen outside a school's shared records and
 * must be kept even when the request that caused them fails.
 *
 * Append-only: the database refuses edits and early deletion (migration 004).
 * Kept as long as the school keeps its change history.
 *
 * Never write a password, a token, a full network address, or text someone
 * typed that did not match an account (people type passwords in the wrong box).
 */
import type { Session } from "./auth";
import type { Db } from "./db";
import { HttpError } from "./schools";

/** The actor for things done with the command line on the server itself. */
export const SERVER_COMMAND = "RealPass server command";

export type AccessEventType =
  | "school.created"
  | "invitation.created"
  | "invitation.revoked"
  | "member.joined"
  | "member.removed"
  | "device.created"
  | "device.revoked"
  | "sign-in.succeeded"
  | "sign-in.failed"
  | "sign-in.blocked"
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

/** 192.0.2.44 → 192.0.2.x. Enough to tell "at school" from "somewhere else". */
export function networkOf(address: string): string | null {
  const v4 = /^(\d+\.\d+\.\d+)\.\d+$/.exec(address);
  if (v4) return `${v4[1]}.x`;
  return address.includes(":") ? `${address.split(":").slice(0, 3).join(":")}::x` : null;
}

export function recordAccess(db: Db, schoolId: string, type: AccessEventType, e: { actor: string; target: string; detail?: string; address?: string }) {
  db.prepare("INSERT INTO access_events (school_id, at, type, actor, target, detail, network) VALUES (?, ?, ?, ?, ?, ?, ?)").run(schoolId, Date.now(), type, e.actor, e.target, e.detail ?? null, e.address ? networkOf(e.address) : null);
}

/** Records a wrong password for an account at every school the account belongs to. */
export function recordFailedSignIn(db: Db, userId: string, blocked: boolean, e: { address: string; detail?: string }) {
  const rows = db.prepare("SELECT m.school_id, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.status = 'active' AND u.is_demo = 0").all(userId) as { school_id: string; name: string }[];
  for (const r of rows) {
    const entry = { actor: "Someone not signed in", target: r.name, address: e.address };
    recordAccess(db, r.school_id, "sign-in.failed", { ...entry, detail: e.detail ?? "Wrong password" });
    if (blocked) recordAccess(db, r.school_id, "sign-in.blocked", { ...entry, detail: "Too many wrong passwords. No more tries for up to 15 minutes from browsers this account has not used before." });
  }
}

export const LOG_PAGE = 100;

/** Newest first. `before` is the id of the last event already shown. */
export function listAccess(db: Db, session: Session, before?: number): { events: AccessEvent[]; more: boolean } {
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can see this.");
  const rows = db.prepare("SELECT id, at, type, actor, target, detail, network FROM access_events WHERE school_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(session.schoolId, before ?? Number.MAX_SAFE_INTEGER, LOG_PAGE + 1) as unknown as AccessEvent[];
  return { events: rows.slice(0, LOG_PAGE), more: rows.length > LOG_PAGE };
}
