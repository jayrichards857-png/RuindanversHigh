import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { FILE_BYTES, rosterFromFile } from "@/server/roster";

export const runtime = "nodejs";

/** Many people from a file: first a preview, then the same again to do it. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  if (session.role !== "admin") return json({ error: "Only administrators can manage people and devices." }, 403); // before reading a large body
  return json(await rosterFromFile(getDb(), session, await readJson(req, FILE_BYTES)));
});
