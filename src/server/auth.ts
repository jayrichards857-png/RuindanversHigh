/**
 * Accounts and sessions.
 *
 *  - Real schools: people sign in with email and password. Accounts are only
 *    created by accepting an invitation from a school administrator (or the
 *    first-admin invitation printed by `npm run school:create`). There is no
 *    default password, no shared administrator account and no bypass.
 *  - Demo schools: a demo code opens a session as one of that demo school's
 *    fictional accounts. Demo accounts have no password, cannot sign in any
 *    other way, and their sessions are bound to that demo school only.
 *
 * Passwords are hashed with scrypt (Node's crypto). Session tokens are random
 * 256-bit values; the database stores only their SHA-256 hash. The browser
 * keeps the token in an HttpOnly, SameSite=Lax cookie.
 */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { Role } from "@/lib/types";
import type { Db } from "./db";

export const SESSION_COOKIE = "rp_session";
const HOUR = 60 * 60_000;
export const SESSION_HOURS = { real: 12, demo: 8 };

/* ------------------------------ Passwords ------------------------------ */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) {
    // Spend the same time as a real check so unknown emails are not detectable by timing.
    scryptSync(password, "realpass-dummy-salt", SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return false;
  }
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Minimum password rules for real accounts. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "Passwords need at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return "Passwords need at least one letter and one number.";
  return null;
}

/* ------------------------------- Tokens -------------------------------- */

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

/* ------------------------------ Sessions ------------------------------- */

export interface Session {
  tokenHash: string;
  userId: string;
  userName: string;
  email: string | null;
  membershipId: string;
  schoolId: string;
  schoolCode: string;
  schoolName: string;
  role: Role;
  studentId: string | null;
  teacherId: string | null;
  demo: boolean;
  expiresAt: number;
}

export function createSession(db: Db, membershipId: string, demo: boolean): { token: string; expiresAt: number } {
  const m = db.prepare("SELECT id, user_id, school_id FROM memberships WHERE id = ? AND status = 'active'").get(membershipId) as { id: string; user_id: string; school_id: string } | undefined;
  if (!m) throw new Error("Membership not active");
  const token = newToken();
  const now = Date.now();
  const expiresAt = now + (demo ? SESSION_HOURS.demo : SESSION_HOURS.real) * HOUR;
  db.prepare("INSERT INTO sessions (token_hash, user_id, membership_id, school_id, is_demo, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    sha256(token),
    m.user_id,
    m.id,
    m.school_id,
    demo ? 1 : 0,
    now,
    expiresAt,
    now,
  );
  return { token, expiresAt };
}

/** Resolves a cookie token to a live session, or null. Removed members and expired sessions never resolve. */
export function readSession(db: Db, token: string | undefined | null): Session | null {
  if (!token || token.length > 200) return null;
  return readSessionByHash(db, sha256(token));
}

/**
 * Demo schools only: the same session continues as another of that school's
 * fictional accounts. Keeping the token means requests already in flight
 * are not signed out by the switch. Never crosses schools.
 */
export function switchDemoMembership(db: Db, session: Session, membershipId: string): Session {
  const r = db
    .prepare(
      `UPDATE sessions SET membership_id = m.id, user_id = m.user_id
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE sessions.token_hash = ? AND sessions.is_demo = 1 AND m.id = ? AND m.school_id = sessions.school_id AND u.is_demo = 1 AND m.status = 'active'`,
    )
    .run(session.tokenHash, membershipId);
  if (!r.changes) throw new Error("Demo role switch refused");
  return readSessionByHash(db, session.tokenHash)!;
}

/**
 * Looks the session up again. A request's body can arrive long after its
 * cookie was checked; by then the person may have been removed or signed out.
 * Call this inside the transaction that makes the change.
 */
export function refreshSession(db: Db, session: Session): Session | null {
  return readSessionByHash(db, session.tokenHash);
}

function readSessionByHash(db: Db, tokenHash: string): Session | null {
  const row = db
    .prepare(
      `SELECT s.token_hash, s.expires_at, s.is_demo, u.id AS user_id, u.name AS user_name, u.email, m.id AS membership_id, m.role, m.student_id, m.teacher_id,
              sc.id AS school_id, sc.code, sc.name AS school_name, sc.is_demo AS school_demo
         FROM sessions s
         JOIN memberships m ON m.id = s.membership_id AND m.status = 'active'
         JOIN users u ON u.id = s.user_id
         JOIN schools sc ON sc.id = s.school_id AND sc.id = m.school_id
        WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  const now = Date.now();
  if ((row.expires_at as number) <= now) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(row.token_hash as string);
    return null;
  }
  // A demo session can only ever belong to a demo school.
  if (row.is_demo && !row.school_demo) return null;
  return {
    tokenHash: row.token_hash as string,
    userId: row.user_id as string,
    userName: row.user_name as string,
    email: (row.email as string | null) ?? null,
    membershipId: row.membership_id as string,
    schoolId: row.school_id as string,
    schoolCode: row.code as string,
    schoolName: row.school_name as string,
    role: row.role as Role,
    studentId: (row.student_id as string | null) ?? null,
    teacherId: (row.teacher_id as string | null) ?? null,
    demo: Boolean(row.is_demo),
    expiresAt: row.expires_at as number,
  };
}

export function deleteSession(db: Db, tokenHash: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function purgeSessions(db: Db) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
}

/* --------------------------- Sign-in throttle --------------------------- */

const attempts = new Map<string, { n: number; first: number }>();
const WINDOW = 15 * 60_000;
const MAX_ATTEMPTS = 8;

/** Simple in-process limiter for password sign-in and invitation acceptance. */
export function throttle(key: string): boolean {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.first > WINDOW) {
    attempts.set(key, { n: 1, first: now });
    return true;
  }
  a.n += 1;
  return a.n <= MAX_ATTEMPTS;
}

export function clearThrottle(key: string) {
  attempts.delete(key);
}
