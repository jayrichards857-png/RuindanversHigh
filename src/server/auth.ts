/**
 * Accounts and sessions.
 *
 *  - Real schools: people sign in with email and password. Accounts are only
 *    created by accepting an invitation from a school administrator (or the
 *    first-admin invitation printed by `npm run school:create`). There is no
 *    default password, no shared administrator account and no bypass.
 *  - An account belongs to one school. Nothing a school does to it can reach
 *    another school.
 *  - Demo schools: a demo code opens a session as one of that demo school's
 *    fictional accounts. Demo accounts have no password, cannot sign in any
 *    other way, and their sessions are bound to that demo school only.
 *
 * Session tokens are random 256-bit values; the database stores only their
 * SHA-256 hash. The browser keeps the token in an HttpOnly, SameSite=Lax cookie.
 */
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { signInRules, twoStepRequired } from "@/lib/sign-in-rules";
import type { Role, SignInRules } from "@/lib/types";
import { inSchool, type Db, type Queryable, type Tx } from "./db";
import { networkOf } from "./network";
import { secretsReady } from "./secrets";

export const SESSION_COOKIE = "rp_session";
const MIN = 60_000;
const HOUR = 60 * MIN;
export const SESSION_HOURS = { real: 12, demo: 8 };

/* ------------------------------ Passwords ------------------------------ */

/**
 * scrypt with the strength OWASP recommends (N=2^15, r=8, p=3: 32 MB and about
 * 0.2 seconds each). Slow on purpose: it is what makes a stolen database
 * expensive to guess passwords from. It runs outside the main thread, so other
 * requests continue meanwhile.
 */
const SCRYPT = { N: 32_768, r: 8, p: 3 };
const KEY_LENGTH = 64;
const derive = promisify<string, Buffer, number, { N: number; r: number; p: number; maxmem: number }, Buffer>(scrypt);
const run = (password: string, salt: Buffer, length: number, c: typeof SCRYPT) => derive(password.normalize("NFKC"), salt, length, { ...c, maxmem: 256 * c.N * c.r });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await run(password, salt, KEY_LENGTH, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = (stored ?? "").split("$");
  if (kind !== "scrypt") {
    // Spend the same time as a real check, so an email without an account can't be told apart by timing.
    await run(password, Buffer.from("realpass-dummy-salt"), KEY_LENGTH, SCRYPT);
    return false;
  }
  const expected = Buffer.from(hash, "base64");
  const actual = await run(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected);
}

/** Made with older, weaker settings: hash it again the next time the person types it. */
export const needsRehash = (stored: string) => !stored.startsWith(`scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$`);

/** Words that most guessed passwords are built from. */
const COMMON = ["password", "passwort", "qwerty", "qwertyuiop", "asdfghjkl", "letmein", "welcome", "iloveyou", "sunshine", "princess", "football", "baseball", "basketball", "superman", "batman", "pokemon", "minecraft", "fortnite", "roblox", "monkey", "dragon", "master", "shadow", "michael", "jordan", "computer", "internet", "changeme", "default", "secret", "trustno", "whatever", "freedom", "charlie", "chocolate", "student", "teacher", "admin", "administrator", "principal", "school", "highschool", "homework", "realpass", "halltempo", "hallpass", "summer", "winter", "spring", "autumn", "january", "february", "september", "october", "november", "december", "abcdefghij", "abc", "test", "testing", "hello", "helloworld", "login", "access", "temp", "temporary"];
const LOOKALIKE: Record<string, string> = { "0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/**
 * Minimum password rules for real accounts. Length matters most; the rest
 * stops the passwords people try first ("Password123", "Welcome2026!", their
 * own name). `about` is what a guesser would know: name, email, school.
 */
export function passwordProblem(password: string, about: (string | null | undefined)[] = []): string | null {
  if (password.length < 10) return "Passwords need at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return "Passwords need at least one letter and one number.";
  const lower = password.toLowerCase();
  const letters = (s: string) => s.replace(/[^a-z]/g, "");
  const cores = [letters(lower), letters([...lower.replace(/[\d\W_]+$/, "")].map((c) => LOOKALIKE[c] ?? c).join(""))];
  const easy = "That password is too easy to guess. Try three or four unrelated words and a number.";
  const mostlyDigits = letters(lower).length < 3 && !/[^\x00-\x7f]/.test(password);
  if (cores.some((c) => COMMON.includes(c)) || new Set(lower).size < 5 || mostlyDigits) return easy;
  const known = about.flatMap((x) => (x ?? "").toLowerCase().replace(/@.*/, "").split(/[^a-z]+/)).filter((x) => x.length >= 3);
  // What is left after taking out names and common words must still be worth guessing.
  let rest = lower;
  for (const w of [...known, ...COMMON.filter((c) => c.length > 4)].sort((a, b) => b.length - a.length)) rest = rest.replaceAll(w, "");
  if (rest !== lower && rest.replace(/[^a-z]/g, "").length < 4) return `${easy.split(".")[0]}. Don't build it from your name, your school or a common word.`;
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
  /** When this sign-in ends, however active the person is. */
  expiresAt: number;
  id: string;
  createdAt: number;
  lastSeenAt: number;
  /** Minutes of no activity after which this person's school signs them out. */
  idleMinutes: number;
  hasPassword: boolean;
  twoStep: boolean;
  /** The school requires two-step sign-in for this role. */
  twoStepRequired: boolean;
  /** …and this person hasn't set it up. */
  mustSetUpTwoStep: boolean;
}

export type SignInWay = "password" | "invitation" | "google" | "clever" | "demo";
const MAX_SESSIONS = 20;

export async function createSession(t: Tx, membershipId: string, via: SignInWay, from: { device?: string; address?: string } = {}): Promise<{ token: string; expiresAt: number }> {
  const demo = via === "demo";
  const token = newToken();
  const now = Date.now();
  const expiresAt = now + (demo ? SESSION_HOURS.demo : SESSION_HOURS.real) * HOUR;
  const made = await t.run(
    `INSERT INTO sessions (token_hash, user_id, membership_id, school_id, is_demo, created_at, expires_at, last_seen_at, via, device, network)
     SELECT $1, user_id, id, school_id, $3, $4, $5, $4, $7, $8, $9 FROM memberships WHERE id = $2 AND school_id = $6 AND status = 'active'`,
    [sha256(token), membershipId, demo, now, expiresAt, t.schoolId, via, from.device ?? null, from.address ? networkOf(from.address) : null],
  );
  if (!made) throw new Error("Membership not active");
  // Forgotten sign-ins don't pile up. Everyone in a demo school shares one account, so not there.
  if (!demo) await t.run("DELETE FROM sessions WHERE membership_id = $1 AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE membership_id = $1 ORDER BY created_at DESC, id LIMIT $2)", [membershipId, MAX_SESSIONS]);
  return { token, expiresAt };
}

/** Resolves a cookie token to a live session, or null. Removed members and expired sessions never resolve. */
export async function readSession(db: Db, token: string | undefined | null): Promise<Session | null> {
  if (!token || token.length > 200) return null;
  return readSessionByHash(db, sha256(token));
}

/**
 * Demo schools only: the same session continues as another of that school's
 * fictional accounts. Keeping the token means requests already in flight
 * are not signed out by the switch. Never crosses schools.
 */
export async function switchDemoMembership(db: Db, session: Session, membershipId: string): Promise<Session> {
  return inSchool(db, session.schoolId, async (t) => {
    const changed = await t.run(
      `UPDATE sessions SET membership_id = m.id, user_id = m.user_id
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE sessions.token_hash = $1 AND sessions.is_demo AND m.id = $2 AND m.school_id = $3 AND u.is_demo AND m.status = 'active'`,
      [session.tokenHash, membershipId, session.schoolId],
    );
    if (!changed) throw new Error("Demo role switch refused");
    return (await readSessionByHash(t, session.tokenHash))!;
  });
}

/** The fictional account a demo school has for this role. */
export async function demoMembership(db: Db, schoolId: string, role: Role): Promise<string | undefined> {
  const m = await inSchool(db, schoolId, (t) => t.one<{ id: string }>("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND m.role = $2 AND u.is_demo AND m.status = 'active'", [schoolId, role]));
  return m?.id;
}

/**
 * Looks the session up again. A request's body can arrive long after its
 * cookie was checked; by then the person may have been removed or signed out.
 * Call this inside the transaction that makes the change.
 */
export function refreshSession(t: Tx, session: Session): Promise<Session | null> {
  return readSessionByHash(t, session.tokenHash);
}

/** Remembers that a person did something. At most one write a minute. */
export async function noteActivity(db: Db, s: Session, now = Date.now()) {
  if (now - s.lastSeenAt < MIN) return;
  await inSchool(db, s.schoolId, (t) => t.run("UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1 AND last_seen_at < $2", [s.tokenHash, now]));
}

interface SessionRow {
  id: string;
  created_at: number;
  last_seen_at: number;
  sign_in_rules: Partial<SignInRules> | null;
  has_password: boolean;
  two_step: boolean;
  token_hash: string;
  school_id: string;
  code: string;
  school_name: string;
  school_demo: boolean;
  is_demo: boolean;
  expires_at: number;
  user_id: string;
  user_name: string;
  email: string | null;
  membership_id: string;
  role: Role;
  student_id: string | null;
  teacher_id: string | null;
}

async function readSessionByHash(q: Queryable, tokenHash: string): Promise<Session | null> {
  const row = await q.one<SessionRow>("SELECT * FROM session_by_token($1)", [tokenHash]);
  if (!row || row.expires_at <= Date.now()) return null;
  // A demo session can only ever belong to a demo school.
  if (row.is_demo !== row.school_demo) return null;
  const rules = signInRules(row.sign_in_rules);
  const idleMinutes = rules.idleMinutes[row.role];
  if (!row.is_demo && Date.now() - row.last_seen_at > idleMinutes * MIN) return null;
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    userName: row.user_name,
    email: row.email,
    membershipId: row.membership_id,
    schoolId: row.school_id,
    schoolCode: row.code,
    schoolName: row.school_name,
    role: row.role,
    studentId: row.student_id,
    teacherId: row.teacher_id,
    demo: row.is_demo,
    expiresAt: row.expires_at,
    id: row.id,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    idleMinutes,
    hasPassword: row.has_password,
    twoStep: row.two_step,
    twoStepRequired: !row.is_demo && twoStepRequired(rules, row.role),
    // Not asked of someone whose server can't store the key safely: that would lock them out.
    mustSetUpTwoStep: !row.is_demo && !row.two_step && twoStepRequired(rules, row.role) && secretsReady(),
  };
}

export async function deleteSession(db: Db | Tx, session: Session) {
  await inSchool(db, session.schoolId, (t) => t.run("DELETE FROM sessions WHERE token_hash = $1", [session.tokenHash]));
}
