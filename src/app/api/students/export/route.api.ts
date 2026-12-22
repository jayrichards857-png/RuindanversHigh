import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";
import { exportStudent } from "@/server/records";

export const runtime = "nodejs";

/** Administrators: everything held about one student, to give to the family. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await exportStudent(getDb(), session, await readJson(req), visitor(req)));
});
