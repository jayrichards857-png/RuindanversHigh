import { isObj, oneOf, str } from "@/lib/commands";
import { isDemoCode } from "@/lib/demo-schools";
import { createSession } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, clientAddress, currentSession, demoEnabled, handle, json, readJson, sessionCookie } from "@/server/http";
import { takeByAddress } from "@/server/limits";
import { findSchoolByCode } from "@/server/repo";
import { HttpError, seedDemoSchools } from "@/server/schools";
import { deleteSession } from "@/server/auth";

export const runtime = "nodejs";

/**
 * Opens a demo school as one of its fictional accounts. Only works for the
 * three demo schools; a real school's code is refused here.
 */
export const POST = handle(async (req) => {
  checkSameSite(req);
  if (!demoEnabled()) throw new HttpError(404, "Demo schools are turned off on this server.");
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  const code = str(body, "code", { max: 40 })!.toUpperCase();
  const role = oneOf(body, "role", ["student", "teacher", "admin"] as const)!;
  if (!isDemoCode(code)) throw new HttpError(403, "That is not a demo code. Real schools sign in with email and password.");
  const db = getDb();
  takeByAddress(db, "demo", clientAddress(req), "Too many demo sessions were opened from this network.");
  seedDemoSchools(db);
  const school = findSchoolByCode(db, code);
  if (!school || !school.is_demo) throw new HttpError(403, "That is not a demo school.");
  const m = db.prepare("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = ? AND m.role = ? AND u.is_demo = 1 AND m.status = 'active'").get(school.id, role) as { id: string } | undefined;
  if (!m) throw new HttpError(500, "Demo account missing. Run npm run db:seed.");
  const old = currentSession(req);
  if (old) deleteSession(db, old.tokenHash);
  const { token, expiresAt } = createSession(db, m.id, true);
  return json({ ok: true, school: school.name, role }, 200, { "set-cookie": sessionCookie(req, token, expiresAt) });
});
