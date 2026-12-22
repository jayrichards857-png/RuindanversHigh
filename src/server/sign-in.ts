/**
 * Signing in to a real school. However someone proves who they are (password,
 * invitation, Google, Clever), they end up in openSession(), the only place
 * that starts a session.
 *
 *   password ok, no two-step      → session
 *   password ok, two-step is on   → a 5-minute "second step" token → code → session
 */
import { isObj, str, ValidationError } from "@/lib/commands";
import { recordAccess, recordFailedSignIn } from "./access-log";
import { createSession, hashPassword, needsRehash, newToken, sha256, verifyPassword, type SignInWay } from "./auth";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import type { Visitor } from "./http";
import { limitCodes, limitGuesses, rememberBrowser } from "./limits";
import { findSchoolByCode } from "./repo";
import { checkSecondFactor } from "./two-step";

const WRONG = "Email or password is incorrect for this school.";
const SECOND_STEP_MS = 5 * 60_000;

export interface Opened {
  kind: "session";
  school: string;
  token: string;
  expiresAt: number;
  /** Marks the browser as one this account has used. Only after a password: see limits.ts. */
  browser: string | null;
}
export type SignInResult = Opened | { kind: "code"; challenge: string };

export interface Account {
  id: string;
  name: string;
  email: string;
  membership_id: string;
}

/** Starts a session, writes it in the sign-in record and remembers the browser. */
export async function openSession(t: Tx, user: Account, via: SignInWay, v: Visitor, detail?: string): Promise<Omit<Opened, "school">> {
  // Someone who just joined already has a "Joined" line.
  if (via !== "invitation") await recordAccess(t, "sign-in.succeeded", { actor: user.name, target: user.name, detail: detail ? `${user.email}, ${detail}` : user.email, address: v.address });
  await t.run("UPDATE users SET joined_at = $2 WHERE id = $1 AND joined_at IS NULL", [user.id, Date.now()]);
  const { token, expiresAt } = await createSession(t, user.membership_id, via, v);
  return { kind: "session", token, expiresAt, browser: via === "google" || via === "clever" ? null : await rememberBrowser(t, v.browser, user.id) };
}

/** After the first proof: a session, or a request for the two-step code. */
export async function afterFirstProof(t: Tx, user: Account & { two_step: boolean }, school: string, via: SignInWay, v: Visitor): Promise<SignInResult> {
  if (!user.two_step) return { ...(await openSession(t, user, via, v)), school };
  const challenge = newToken();
  const now = Date.now();
  await t.run("DELETE FROM account_tokens WHERE user_id = $1 AND kind = 'second-step' AND expires_at < $2", [user.id, now]);
  await t.run("INSERT INTO account_tokens (token_hash, school_id, user_id, kind, created_by, created_at, expires_at, via) VALUES ($1, $2, $3, 'second-step', $4, $5, $6, $7)", [sha256(challenge), t.schoolId, user.id, user.name, now, now + SECOND_STEP_MS, via]);
  return { kind: "code", challenge };
}

/** `also` runs once the password was right, in the same transaction (linking a Google or Clever account). */
export async function signInWithPassword(db: Db, body: unknown, v: Visitor, also?: (t: Tx, user: Account) => Promise<void>): Promise<SignInResult> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object.");
  const code = str(body, "code", { max: 40 })!.toUpperCase();
  const email = str(body, "email", { max: 254 })!.toLowerCase();
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  const school = await findSchoolByCode(db, code);
  if (school?.is_demo) throw new HttpError(400, "Demo schools don't use passwords. Choose a role on the demo screen.");
  const user =
    school &&
    (await inSchool(db, school.id, (t) =>
      t.one<Account & { password_hash: string | null; two_step: boolean }>(
        `SELECT u.id, u.name, u.email, u.password_hash, u.totp_since IS NOT NULL AS two_step, m.id AS membership_id
           FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.school_id = $1 AND u.email = $2 AND NOT u.is_demo`,
        [school.id, email],
      ),
    ));
  const ok = await limitGuesses(
    db,
    { school: school?.id ?? code, email, address: v.address, browser: v.browser },
    () => verifyPassword(password, user?.password_hash),
    async (last) => school && user && recordFailedSignIn(db, school.id, user, last, v.address),
  );
  if (!ok || !user || !school) throw new HttpError(401, WRONG);

  const stronger = needsRehash(user.password_hash!) ? await hashPassword(password) : null;
  return inSchool(db, school.id, async (t) => {
    // The password may have been changed, or the person removed, while it was being checked.
    const still = await t.one("SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.id = $1 AND u.password_hash = $2 FOR UPDATE OF u", [user.id, user.password_hash]);
    if (!still) throw new HttpError(401, WRONG);
    if (stronger) await t.run("UPDATE users SET password_hash = $1 WHERE id = $2", [stronger, user.id]);
    await also?.(t, user);
    return afterFirstProof(t, user, school.name, "password", v);
  });
}

/** The second step: a code from the authenticator app, or a recovery code. */
export async function finishSecondStep(db: Db, body: unknown, v: Visitor): Promise<Opened> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object.");
  const challenge = str(body, "challenge", { max: 200 })!;
  const code = str(body, "code", { max: 40 })!;
  const late = new HttpError(401, "That took too long. Please sign in again.");
  const hash = sha256(challenge);
  const schoolId = (await db.one<{ id: string | null }>("SELECT school_by_token('account', $1) AS id", [hash]))?.id;
  if (!schoolId) throw late;
  const user = await inSchool(db, schoolId, (t) =>
    t.one<Account & { school: string; via: SignInWay }>(
      `SELECT u.id, u.name, u.email, m.id AS membership_id, s.name AS school, k.via FROM account_tokens k JOIN users u ON u.id = k.user_id
         JOIN memberships m ON m.user_id = u.id AND m.status = 'active' JOIN schools s ON s.id = k.school_id
        WHERE k.token_hash = $1 AND k.kind = 'second-step' AND k.expires_at > $2`,
      [hash, Date.now()],
    ),
  );
  if (!user) throw late;

  let opened: Opened | undefined;
  const ok = await limitCodes(
    db,
    user.id,
    () =>
      inSchool(db, schoolId, async (t) => {
        const how = await checkSecondFactor(t, user.id, code);
        if (!how) return false;
        // The token works once, also when two requests arrive together.
        if (!(await t.run("DELETE FROM account_tokens WHERE token_hash = $1", [hash]))) throw late;
        if (how.kind === "recovery") await recordAccess(t, "two-step.recovery-used", { actor: user.name, target: user.name, detail: `${how.left} recovery codes left`, address: v.address });
        opened = { ...(await openSession(t, user, user.via, v, how.kind === "recovery" ? "with a recovery code" : "with a two-step code")), school: user.school };
        return true;
      }),
    (last) => recordFailedSignIn(db, schoolId, user, last, v.address, `${user.via === "password" ? "Right password" : "Signed in with a provider"}, wrong two-step code`),
  );
  if (!ok || !opened) throw new HttpError(401, "That code isn't right. Check the app and try the newest code.");
  return opened;
}
