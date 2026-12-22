import { isObj, str } from "@/lib/commands";
import { recordAccess, recordFailedSignIn } from "@/server/access-log";
import { createSession, deleteSession, verifyPassword } from "@/server/auth";
import { getDb } from "@/server/db";
import { browserCookie, checkSameSite, clientAddress, currentSession, handle, json, readCookie, readJson, sessionCookie } from "@/server/http";
import { BROWSER_COOKIE, limitGuesses, rememberBrowser } from "@/server/limits";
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
  const db = getDb();
  const school = findSchoolByCode(db, code);
  if (school?.is_demo) throw new HttpError(400, "Demo schools don't use passwords. Choose a role on the demo screen.");
  const row = school
    ? (db
        .prepare("SELECT u.id AS user_id, u.name, u.password_hash, m.id AS membership_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.school_id = ? AND m.status = 'active' WHERE lower(u.email) = ? AND u.is_demo = 0")
        .get(school.id, email) as { user_id: string; name: string; password_hash: string | null; membership_id: string } | undefined)
    : undefined;
  const browser = readCookie(req, BROWSER_COOKIE);
  const address = clientAddress(req);
  const ok = limitGuesses(
    db,
    { email, address, browser },
    () => verifyPassword(password, row?.password_hash),
    (last) => row && recordFailedSignIn(db, row.user_id, last, { address }),
  );
  if (!ok || !row || !school) throw new HttpError(401, WRONG);
  const old = currentSession(req);
  if (old) deleteSession(db, old.tokenHash);
  const { token, expiresAt } = createSession(db, row.membership_id, false);
  recordAccess(db, school.id, "sign-in.succeeded", { actor: row.name, target: row.name, detail: email, address });
  return json({ ok: true, school: school.name }, 200, {}, [sessionCookie(req, token, expiresAt), browserCookie(req, rememberBrowser(db, browser, row.user_id))]);
});
