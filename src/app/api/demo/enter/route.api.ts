import { isObj, oneOf, str } from "@/lib/commands";
import { isDemoCode } from "@/lib/demo-schools";
import { createSession, deleteSession, demoMembership } from "@/server/auth";
import { getDb, inSchool } from "@/server/db";
import { checkSameSite, currentSession, demoEnabled, handle, json, readJson, sessionCookie, visitor } from "@/server/http";
import { takeByAddress } from "@/server/limits";
import { findSchoolByCode } from "@/server/repo";
import { HttpError } from "@/server/errors";
import { seedDemoSchools } from "@/server/schools";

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
  const role = oneOf(body, "role", ["student", "teacher", "monitor", "admin"] as const)!;
  if (!isDemoCode(code)) throw new HttpError(403, "That is not a demo code. Real schools sign in with email and password.");
  const db = getDb();
  await takeByAddress(db, "demo", visitor(req).address, "Too many demo sessions were opened from this network.");
  await seedDemoSchools(db);
  const school = await findSchoolByCode(db, code);
  if (!school || !school.is_demo) throw new HttpError(403, "That is not a demo school.");
  const m = await demoMembership(db, school.id, role);
  if (!m) throw new HttpError(500, "Demo account missing. Run npm run db:seed.");
  const old = await currentSession(req);
  if (old) await deleteSession(db, old);
  const { token, expiresAt } = await inSchool(db, school.id, (t) => createSession(t, m, "demo", visitor(req)));
  return json({ ok: true, school: school.name, role }, 200, { "set-cookie": sessionCookie(req, token, expiresAt) });
});
