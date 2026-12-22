/**
 * What people do with their own account (password, two-step sign-in, where
 * they are signed in), password reset links, and what administrators can do
 * to help someone who is locked out.
 *
 * Every change is written in the sign-in record the school's administrators see.
 */
import { isObj, str, ValidationError } from "@/lib/commands";
import { PROVIDER_NAME, type Provider } from "@/lib/providers";
import { signInRules, twoStepRequired } from "@/lib/sign-in-rules";
import { SERVER_COMMAND, recordAccess, recordFailedSignIn } from "./access-log";
import { asAdmin, findMember, requireRealSchool } from "./accounts";
import { hashPassword, newToken, passwordProblem, sha256, verifyPassword, type Session } from "./auth";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import type { Visitor } from "./http";
import { limitGuesses, takeByAddress, takeForAccount } from "./limits";
import { log } from "./log";
import { mailReady, publicUrl, sendMail } from "./mail";
import { findSchoolByCode } from "./repo";
import { secretsReady } from "./secrets";
import { clearTwoStep, confirmTwoStep, newCodes, startTwoStep } from "./two-step";

const HOUR = 60 * 60_000;
const RESET_HOURS = { link: 24, email: 1 };

function own(session: Session) {
  if (session.demo) throw new HttpError(403, "Demo accounts are fictional and shared. They have no password or settings of their own.");
}

/**
 * Asks for the password again before something that would let a person at an
 * unlocked computer take over the account, or that can't be undone. Someone
 * who only signs in with Google or Clever has no password here: a sign-in
 * within the last 10 minutes counts instead.
 */
export async function confirmIdentity(db: Db, session: Session, password: unknown, v: Visitor) {
  own(session);
  if (!session.hasPassword) {
    if (Date.now() - session.createdAt < 10 * 60_000) return;
    throw new HttpError(403, "For your safety, sign out and in again, then do this within 10 minutes.", "confirm");
  }
  if (typeof password !== "string" || !password) throw new HttpError(403, "Enter your password to confirm.", "confirm");
  const row = await inSchool(db, session.schoolId, (t) => t.one<{ password_hash: string | null }>("SELECT password_hash FROM users WHERE id = $1", [session.userId]));
  const ok = await limitGuesses(
    db,
    { school: session.schoolId, email: session.email!, address: v.address, browser: v.browser },
    () => verifyPassword(password.slice(0, 200), row?.password_hash),
    (last) => recordFailedSignIn(db, session.schoolId, { name: session.userName, email: session.email! }, last, v.address, "Wrong password while already signed in"),
  );
  if (!ok) throw new HttpError(403, "That password isn't right.", "confirm");
}

/* ----------------------------- Your account ---------------------------- */

export interface AccountInfo {
  name: string;
  email: string;
  hasPassword: boolean;
  signsInWith: Provider[];
  passwordChangedAt: number | null;
  twoStep: { on: boolean; required: boolean; available: boolean; recoveryCodesLeft: number };
  sessions: { id: string; current: boolean; device: string; network: string | null; since: number; lastSeenAt: number }[];
}

export async function accountInfo(db: Db, session: Session): Promise<AccountInfo> {
  own(session);
  return inSchool(db, session.schoolId, async (t) => {
    const u = (await t.one<{ password_changed_at: number | null; codes: number; rules: Parameters<typeof signInRules>[0] }>(
      "SELECT u.password_changed_at, coalesce(jsonb_array_length(u.recovery_codes_json), 0) AS codes, (SELECT settings_json -> 'signIn' FROM school_settings WHERE school_id = u.school_id) AS rules FROM users u WHERE u.id = $1",
      [session.userId],
    ))!;
    const rules = signInRules(u.rules);
    const now = Date.now();
    const rows = await t.all<{ id: string; device: string | null; network: string | null; created_at: number; last_seen_at: number }>(
      "SELECT id, device, network, created_at, last_seen_at FROM sessions WHERE user_id = $1 AND expires_at > $2 AND last_seen_at > $3 ORDER BY last_seen_at DESC",
      [session.userId, now, now - session.idleMinutes * 60_000],
    );
    return {
      name: session.userName,
      email: session.email ?? "",
      hasPassword: session.hasPassword,
      signsInWith: (await t.all<{ provider: Provider }>("SELECT provider FROM identities WHERE school_id = $1 AND user_id = $2 AND confirmed ORDER BY provider", [t.schoolId, session.userId])).map((x) => x.provider),
      passwordChangedAt: u.password_changed_at,
      twoStep: { on: session.twoStep, required: twoStepRequired(rules, session.role), available: secretsReady(), recoveryCodesLeft: u.codes },
      sessions: rows.map((r) => ({ id: r.id, current: r.id === session.id, device: r.device ?? "Unknown device", network: r.network, since: r.created_at, lastSeenAt: r.last_seen_at })),
    };
  });
}

/** Saves a new password, signs the account out everywhere (except `keep`) and cancels links made for the old one. */
async function setPassword(t: Tx, userId: string, hash: string, keep: string | null) {
  await t.run("UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1", [userId, hash, Date.now()]);
  await t.run("DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2", [userId, keep]);
  await t.run("DELETE FROM account_tokens WHERE user_id = $1", [userId]);
  // Whoever knew the old password may have used it on a browser of their own.
  await t.run("DELETE FROM known_browsers WHERE user_id = $1", [userId]);
}

export async function changePassword(db: Db, session: Session, body: unknown, v: Visitor) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const next = typeof body.next === "string" ? body.next : "";
  const problem = passwordProblem(next, [session.userName, session.email, session.schoolName, session.schoolCode]);
  if (problem) throw new ValidationError(problem);
  await confirmIdentity(db, session, body.password, v);
  if (next === body.password) throw new ValidationError("Choose a password you aren't using now.");
  const hash = await hashPassword(next);
  await inSchool(db, session.schoolId, async (t) => {
    await setPassword(t, session.userId, hash, session.tokenHash);
    await recordAccess(t, "password.changed", { actor: session.userName, target: session.userName, detail: "Signed out everywhere else", address: v.address });
  });
  await notify(session.email, session.schoolName, "Your RealPass password was changed.");
}

/** Tells the owner by email, when the server can send any. Not waited for by the person who made the change. */
async function notify(email: string | null, school: string, what: string) {
  if (email && mailReady()) void sendMail({ to: email, subject: `${what.replace(/\.$/, "")} (${school})`, lines: [`${what} School: ${school}.`, "If this was you, there is nothing to do. If it wasn't, tell your school's RealPass administrator right away."] });
}

export async function endSessions(db: Db, session: Session, body: unknown): Promise<number> {
  own(session);
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const id = str(body, "id", { max: 80, optional: true });
  return inSchool(db, session.schoolId, async (t) => {
    const ended = id
      ? await t.run("DELETE FROM sessions WHERE user_id = $1 AND id = $2", [session.userId, id])
      : await t.run("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [session.userId, session.tokenHash]);
    if (id && !ended) throw new HttpError(404, "That sign-in has already ended.");
    if (ended) await recordAccess(t, "sessions.ended", { actor: session.userName, target: session.userName, detail: id ? "One device" : "Everywhere else" });
    return ended;
  });
}

export async function twoStepAction(db: Db, session: Session, body: unknown, v: Visitor): Promise<unknown> {
  own(session);
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const action = str(body, "action", { max: 20 });
  if (action === "confirm") return { codes: await confirmTwoStep(db, session, str(body, "code", { max: 20 })!) };
  if (action !== "start" && action !== "off" && action !== "new-codes") throw new ValidationError("Unknown action");
  await confirmIdentity(db, session, body.password, v);
  if (action === "start") return startTwoStep(db, session);
  if (action === "new-codes") return { codes: await newCodes(db, session) };
  await inSchool(db, session.schoolId, (t) => clearTwoStep(t, session.userId, session.userName, session.userName));
  await notify(session.email, session.schoolName, "Two-step sign-in was turned off for your RealPass account.");
  return { ok: true };
}

/* ------------------------------ Reset links ----------------------------- */

/** Makes a one-time link that sets a new password. An earlier one stops working. */
async function createResetToken(t: Tx, userId: string, by: string, hours: number): Promise<string> {
  const token = newToken();
  const now = Date.now();
  await t.run("DELETE FROM account_tokens WHERE user_id = $1 AND kind = 'reset'", [userId]);
  await t.run("INSERT INTO account_tokens (token_hash, school_id, user_id, kind, created_by, created_at, expires_at) VALUES ($1, $2, $3, 'reset', $4, $5, $6)", [sha256(token), t.schoolId, userId, by, now, now + hours * HOUR]);
  return token;
}

const resetUrl = (token: string) => `${publicUrl()}/app/reset#token=${token}`;

/**
 * "Forgot password". The answer is always the same and doesn't wait for the
 * work, so nobody can find out which emails have an account.
 */
export async function forgotPassword(db: Db, body: unknown, v: Visitor) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const code = str(body, "code", { max: 40 })!.toUpperCase();
  const email = str(body, "email", { max: 254 })!.toLowerCase();
  if (!mailReady()) throw new HttpError(503, "This RealPass server can't send email. Ask a school administrator for a reset link.");
  await takeByAddress(db, "forgot-address", v.address, "Too many password reset requests from this network.");
  void (async () => {
    const school = await findSchoolByCode(db, code);
    if (!school || school.is_demo) return;
    const user = await inSchool(db, school.id, (t) => t.one<{ id: string; name: string }>("SELECT u.id, u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.school_id = $1 AND u.email = $2 AND NOT u.is_demo", [school.id, email]));
    if (!user || !(await takeForAccount(db, "forgot", user.id))) return;
    const token = await inSchool(db, school.id, async (t) => {
      await recordAccess(t, "password.reset-link", { actor: "Someone not signed in", target: user.name, detail: `Emailed to ${email}`, address: v.address });
      return createResetToken(t, user.id, "Emailed to the account", RESET_HOURS.email);
    });
    await sendMail({
      to: email,
      subject: `Reset your RealPass password (${school.name})`,
      lines: [`Hello ${user.name},`, `Someone asked to reset your RealPass password at ${school.name}. The link works once, for one hour.`, "If it wasn't you, ignore this email. Your password stays the same."],
      link: { label: "Choose a new password", url: resetUrl(token) },
    });
  })().catch((e) => log.error("a password reset email failed", e));
}

interface ResetRow {
  user_id: string;
  name: string;
  email: string;
  school: string;
  code: string;
}

async function findReset(t: Tx, token: string): Promise<ResetRow> {
  const r = await t.one<ResetRow>(
    `SELECT u.id AS user_id, u.name, u.email, s.name AS school, s.code FROM account_tokens k JOIN users u ON u.id = k.user_id JOIN schools s ON s.id = k.school_id
       JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE k.token_hash = $1 AND k.kind = 'reset' AND k.expires_at > $2`,
    [sha256(token), Date.now()],
  );
  if (!r) throw new HttpError(410, "This reset link has expired or was already used. Ask for a new one.");
  return r;
}

async function openReset(db: Db, token: string, address: string): Promise<{ schoolId: string; row: ResetRow }> {
  const schoolId = (await db.one<{ id: string | null }>("SELECT school_by_token('account', $1) AS id", [sha256(token)]))?.id;
  if (!schoolId) {
    await takeByAddress(db, "link", address, "Too many links that don't exist were tried from this network.");
    throw new HttpError(410, "This reset link has expired or was already used. Ask for a new one.");
  }
  return { schoolId, row: await inSchool(db, schoolId, (t) => findReset(t, token)) };
}

export async function previewReset(db: Db, body: unknown, v: Visitor) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const { row } = await openReset(db, str(body, "token", { max: 200 })!, v.address);
  return { name: row.name, email: row.email, schoolName: row.school, schoolCode: row.code };
}

/** Sets the new password. The person then signs in with it, so two-step sign-in still applies. */
export async function resetPassword(db: Db, body: unknown, v: Visitor) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const token = str(body, "token", { max: 200 })!;
  const password = typeof body.password === "string" ? body.password : "";
  const { schoolId, row } = await openReset(db, token, v.address);
  const problem = passwordProblem(password, [row.name, row.email, row.school, row.code]);
  if (problem) throw new ValidationError(problem);
  const hash = await hashPassword(password);
  await inSchool(db, schoolId, async (t) => {
    await t.one("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [row.user_id]);
    await findReset(t, token); // still unused?
    await setPassword(t, row.user_id, hash, null);
    await recordAccess(t, "password.reset", { actor: row.name, target: row.name, detail: "Used a reset link. Signed out everywhere.", address: v.address });
  });
  await notify(row.email, row.school, "Your RealPass password was reset.");
  return { schoolName: row.school, schoolCode: row.code };
}

/* ------------------------- Administrators helping ----------------------- */

export async function memberAction(db: Db, session: Session, body: unknown, v: Visitor): Promise<{ token?: string; emailed?: boolean; ended?: number }> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const id = str(body, "id", { max: 80 })!;
  const action = str(body, "action", { max: 20 });
  if (action !== "reset-link" && action !== "sign-out" && action !== "two-step-off" && action !== "unlink") throw new ValidationError("Unknown action");
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can manage people and devices.");
  // Both of these could be used to get into someone else's account.
  if (action !== "sign-out") await confirmIdentity(db, session, body.password, v);
  const done = await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const m = await findMember(t, id);
    if (id === session.membershipId) throw new HttpError(400, "Use Your account in Settings for your own account.");
    if (action === "sign-out") {
      const ended = await t.run("DELETE FROM sessions WHERE membership_id = $1", [id]);
      await recordAccess(t, "sessions.ended", { actor: session.userName, target: m.name, detail: `Everywhere (${ended})` });
      return { m, ended };
    }
    if (action === "unlink") {
      // For someone whose address moved to a new Google or Clever account. The next sign-in links the new one.
      const ways = await t.all<{ provider: Provider }>("DELETE FROM identities WHERE school_id = $1 AND user_id = $2 RETURNING provider", [t.schoolId, m.user_id]);
      if (!ways.length) throw new HttpError(409, "No Google or Clever account is linked to this person.");
      const ended = await t.run("DELETE FROM sessions WHERE membership_id = $1", [id]);
      await recordAccess(t, "account.linked", { actor: session.userName, target: m.name, detail: `${ways.map((w) => PROVIDER_NAME[w.provider]).join(" and ")} unlinked, and signed out everywhere` });
      return { m, ended };
    }
    if (action === "two-step-off") {
      if (!(await clearTwoStep(t, m.user_id, m.name, session.userName))) throw new HttpError(409, "Two-step sign-in is already off for this person.");
      return { m, ended: await t.run("DELETE FROM sessions WHERE membership_id = $1", [id]) };
    }
    const token = await createResetToken(t, m.user_id, session.userName, RESET_HOURS.link);
    await recordAccess(t, "password.reset-link", { actor: session.userName, target: m.name, detail: `Works once, for ${RESET_HOURS.link} hours` });
    return { m, token };
  });
  if (action === "two-step-off") await notify(done.m.email, session.schoolName, "An administrator turned off two-step sign-in for your RealPass account.");
  if (action !== "reset-link") return { ended: done.ended };
  const emailed = await sendMail({
    to: done.m.email,
    subject: `Set a new RealPass password (${session.schoolName})`,
    lines: [`Hello ${done.m.name},`, `${session.userName} made you a link to set a new RealPass password at ${session.schoolName}. It works once, for ${RESET_HOURS.link} hours.`],
    link: { label: "Choose a new password", url: resetUrl(done.token!) },
  });
  return { token: done.token, emailed };
}

/**
 * For the person who runs the server, when a school's only administrator is
 * locked out (`npm run account:reset`). It needs access to the server itself,
 * so there is no way to do this from the internet.
 */
export async function serverReset(db: Db, code: string, email: string, twoStep: boolean): Promise<string> {
  const school = await findSchoolByCode(db, code);
  if (!school || school.is_demo) throw new HttpError(404, "No real school uses that code.");
  return inSchool(db, school.id, async (t) => {
    const u = await t.one<{ id: string; name: string }>("SELECT u.id, u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.school_id = $1 AND u.email = $2", [school.id, email.trim().toLowerCase()]);
    if (!u) throw new HttpError(404, "Nobody at that school has that email.");
    if (twoStep) await clearTwoStep(t, u.id, u.name, SERVER_COMMAND);
    const token = await createResetToken(t, u.id, SERVER_COMMAND, RESET_HOURS.link);
    await recordAccess(t, "password.reset-link", { actor: SERVER_COMMAND, target: u.name, detail: `Works once, for ${RESET_HOURS.link} hours${twoStep ? ". Two-step sign-in turned off." : ""}` });
    return resetUrl(token);
  });
}
