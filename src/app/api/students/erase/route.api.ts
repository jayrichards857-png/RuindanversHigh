import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";
import { eraseStudent } from "@/server/records";

export const runtime = "nodejs";

/** Administrators: erases one student. Needs their password and the student's name typed out. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await eraseStudent(getDb(), session, await readJson(req), visitor(req)));
});
