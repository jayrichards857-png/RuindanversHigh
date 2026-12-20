import { isObj, oneOf } from "@/lib/commands";
import { switchDemoMembership } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { HttpError, withSchool } from "@/server/schools";

export const runtime = "nodejs";

/** Demo schools only: continue as the same demo school's fictional student, teacher or admin. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = requireSession(req);
  if (!session.demo) throw new HttpError(403, "Role switching exists only in demo schools.");
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  const role = oneOf(body, "role", ["student", "teacher", "admin"] as const)!;
  const db = getDb();
  const m = db.prepare("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = ? AND m.role = ? AND u.is_demo = 1 AND m.status = 'active'").get(session.schoolId, role) as { id: string } | undefined;
  if (!m) throw new HttpError(404, "Demo account missing.");
  const next = switchDemoMembership(db, session, m.id);
  const { snapshot } = withSchool(db, next);
  return json({ snapshot });
});
