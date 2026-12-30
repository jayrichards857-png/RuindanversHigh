/**
 * Two-step sign-in: turning it on and off, and checking the second step.
 * The key the app and the phone share is stored encrypted (secrets.ts), and
 * recovery codes only as hashes.
 */
import { renderSVG } from "uqr";
import { recordAccess } from "./access-log";
import { sha256, type Session } from "./auth";
import { inSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { limitCodes } from "./limits";
import { decryptSecret, encryptSecret, secretsReady } from "./secrets";
import { cleanRecoveryCode, matchTotp, newRecoveryCodes, newTotpSecret, totpUri } from "./totp";

interface Row {
  totp_secret: string | null;
  totp_pending: string | null;
  totp_since: number | null;
  totp_last_step: number | null;
  recovery_codes_json: string[] | null;
}

const lockUser = (t: Tx, userId: string) => t.one<Row>("SELECT totp_secret, totp_pending, totp_since, totp_last_step, recovery_codes_json FROM users WHERE id = $1 FOR UPDATE", [userId]);

/** Uses up a code. The row is locked, so one code can't be used by two requests at once. */
export async function checkSecondFactor(t: Tx, userId: string, typed: string): Promise<{ kind: "app" } | { kind: "recovery"; left: number } | null> {
  const u = await lockUser(t, userId);
  if (!u?.totp_since) return null;
  const digits = typed.replace(/\s/g, "");
  if (/^\d{6}$/.test(digits)) {
    const step = matchTotp(decryptSecret(u.totp_secret!, userId), digits);
    if (step === null || step <= (u.totp_last_step ?? 0)) return null;
    await t.run("UPDATE users SET totp_last_step = $2 WHERE id = $1", [userId, step]);
    return { kind: "app" };
  }
  const hash = sha256(cleanRecoveryCode(typed));
  const codes = u.recovery_codes_json ?? [];
  if (!codes.includes(hash)) return null;
  const left = codes.filter((c) => c !== hash);
  await t.run("UPDATE users SET recovery_codes_json = $2 WHERE id = $1", [userId, toJson(left)]);
  return { kind: "recovery", left: left.length };
}

/** Step 1 of turning it on: a new key, shown as a QR code and as text. Nothing changes until a code from it works. */
export async function startTwoStep(db: Db, session: Session): Promise<{ secret: string; qr: string }> {
  if (!secretsReady()) throw new HttpError(503, "This server isn't set up for two-step sign-in yet. Whoever runs it needs to add REALPASS_SECRET_KEY.");
  const secret = newTotpSecret();
  await inSchool(db, session.schoolId, async (t) => {
    if (session.twoStep) throw new HttpError(409, "Two-step sign-in is already on.");
    await t.run("UPDATE users SET totp_pending = $2 WHERE id = $1 AND totp_since IS NULL", [session.userId, encryptSecret(secret, session.userId)]);
  });
  return { secret: secret.match(/.{4}/g)!.join(" "), qr: renderSVG(totpUri(secret, session.email ?? session.userName, session.schoolName), { border: 2 }) };
}

const freshCodes = () => {
  const codes = newRecoveryCodes();
  return { codes, hashes: toJson(codes.map((c) => sha256(cleanRecoveryCode(c)))) };
};

/** Step 2: the first code proves the phone has the key. Returns the recovery codes, once. */
export async function confirmTwoStep(db: Db, session: Session, typed: string): Promise<string[]> {
  let codes: string[] | undefined;
  await limitCodes(db, session.userId, () =>
    inSchool(db, session.schoolId, async (t) => {
      const u = await lockUser(t, session.userId);
      if (u?.totp_since) throw new HttpError(409, "Two-step sign-in is already on.");
      if (!u?.totp_pending) throw new HttpError(409, "Start again to get a new code to scan.");
      const step = matchTotp(decryptSecret(u.totp_pending, session.userId), typed.replace(/\s/g, ""));
      if (step === null) return false;
      const fresh = freshCodes();
      await t.run("UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_since = $2, totp_last_step = $3, recovery_codes_json = $4 WHERE id = $1", [session.userId, Date.now(), step, fresh.hashes]);
      await recordAccess(t, "two-step.on", { actor: session.userName, target: session.userName });
      codes = fresh.codes;
      return true;
    }),
  );
  if (!codes) throw new HttpError(400, "That code isn't right. Check that the app shows a code for HallTempo, and try the newest one.");
  return codes;
}

export async function newCodes(db: Db, session: Session): Promise<string[]> {
  if (!session.twoStep) throw new HttpError(409, "Two-step sign-in is off.");
  const fresh = freshCodes();
  await inSchool(db, session.schoolId, (t) => t.run("UPDATE users SET recovery_codes_json = $2 WHERE id = $1 AND totp_since IS NOT NULL", [session.userId, fresh.hashes]));
  return fresh.codes;
}

/** Turns it off for someone. `by` is themselves, or an administrator helping with a lost phone. */
export async function clearTwoStep(t: Tx, userId: string, name: string, by: string): Promise<boolean> {
  const was = await t.run("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_since = NULL, recovery_codes_json = NULL WHERE id = $1 AND totp_since IS NOT NULL", [userId]);
  if (was) await recordAccess(t, "two-step.off", { actor: by, target: name });
  return was > 0;
}

