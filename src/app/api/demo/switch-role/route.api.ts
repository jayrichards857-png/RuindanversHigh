import { isObj, oneOf } from "@/lib/commands";
import { demoMembership, switchDemoMembership } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { HttpError } from "@/server/errors";
import { withSchool } from "@/server/schools";

export const runtime = "nodejs";

/** Demo schools only: continue as the same demo school's fictional student, teacher or admin. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  if (!session.demo) throw new HttpError(403, "Role switching exists only in demo schools.");
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  const role = oneOf(body, "role", ["student", "teacher", "monitor", "admin"] as const)!;
  const db = getDb();
  const m = await demoMembership(db, session.schoolId, role);
  if (!m) throw new HttpError(404, "Demo account missing.");
  const next = await switchDemoMembership(db, session, m);
  const { snapshot } = await withSchool(db, next);
  return json({ snapshot });
});
