import { editMember } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Corrects a student's or teacher's details. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  await editMember(getDb(), await requireSession(req), await readJson(req));
  return json({ ok: true });
});
