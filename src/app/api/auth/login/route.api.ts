import { isObj, str } from "@/lib/commands";
import { clearThrottle, createSession, deleteSession, throttle, verifyPassword } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, clientKey, currentSession, handle, json, readJson, sessionCookie } from "@/server/http";
import { findSchoolByCode } from "@/server/repo";
import { HttpError } from "@/server/schools";

export const runtime = "nodejs";

const WRONG = "Email or password is incorrect for this school.";

/** Email and password sign-in for real schools. The school code only picks the school. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  const code = str(body, "code", { max: 40 })!.toUpperCase();
  const email = str(body, "email", { max: 254 })!.toLowerCase();
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  const key = `${clientKey(req)}|${email}`;
  if (!throttle(key)) throw new HttpError(429, "Too many sign-in attempts. Wait 15 minutes and try again.");
  const db = getDb();
  const school = findSchoolByCode(db, code);
  if (!school || school.is_demo) {
    verifyPassword(password, null);
    throw new HttpError(school?.is_demo ? 400 : 401, school?.is_demo ? "Demo schools don't use passwords. Choose a role on the demo screen." : WRONG);
  }
  const row = db
    .prepare("SELECT u.password_hash, m.id AS membership_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.school_id = ? AND m.status = 'active' WHERE lower(u.email) = ? AND u.is_demo = 0")
    .get(school.id, email) as { password_hash: string | null; membership_id: string } | undefined;
  if (!verifyPassword(password, row?.password_hash) || !row) throw new HttpError(401, WRONG);
  clearThrottle(key);
  const old = currentSession(req);
  if (old) deleteSession(db, old.tokenHash);
  const { token, expiresAt } = createSession(db, row.membership_id, false);
  return json({ ok: true, school: school.name }, 200, { "set-cookie": sessionCookie(req, token, expiresAt) });
});
