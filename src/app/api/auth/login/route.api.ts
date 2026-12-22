import { isObj, str } from "@/lib/commands";
import { recordAccess, recordFailedSignIn } from "@/server/access-log";
import { createSession, deleteSession, hashPassword, needsRehash, verifyPassword } from "@/server/auth";
import { getDb, inSchool } from "@/server/db";
import { browserCookie, checkSameSite, clientAddress, currentSession, handle, json, readCookie, readJson, sessionCookie } from "@/server/http";
import { BROWSER_COOKIE, limitGuesses, rememberBrowser } from "@/server/limits";
import { findSchoolByCode } from "@/server/repo";
import { HttpError } from "@/server/errors";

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
  const school = await findSchoolByCode(db, code);
  if (school?.is_demo) throw new HttpError(400, "Demo schools don't use passwords. Choose a role on the demo screen.");
  const user =
    school &&
    (await inSchool(db, school.id, (t) =>
      t.one<{ id: string; name: string; email: string; password_hash: string | null; membership_id: string }>(
        "SELECT u.id, u.name, u.email, u.password_hash, m.id AS membership_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.school_id = $1 AND u.email = $2 AND NOT u.is_demo",
        [school.id, email],
      ),
    ));
  const browser = readCookie(req, BROWSER_COOKIE);
  const address = clientAddress(req);
  const ok = await limitGuesses(
    db,
    { school: school?.id ?? code, email, address, browser },
    () => verifyPassword(password, user?.password_hash),
    async (last) => school && user && recordFailedSignIn(db, school.id, user, last, address),
  );
  if (!ok || !user || !school) throw new HttpError(401, WRONG);

  const stronger = needsRehash(user.password_hash!) ? await hashPassword(password) : null;
  const old = await currentSession(req);
  if (old) await deleteSession(db, old);
  const made = await inSchool(db, school.id, async (t) => {
    if (stronger) await t.run("UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3", [stronger, user.id, user.password_hash]);
    await recordAccess(t, "sign-in.succeeded", { actor: user.name, target: user.name, detail: email, address });
    return { session: await createSession(t, user.membership_id, false), browser: await rememberBrowser(t, browser, user.id) };
  });
  return json({ ok: true, school: school.name }, 200, {}, [sessionCookie(req, made.session.token, made.session.expiresAt), browserCookie(req, made.browser)]);
});
