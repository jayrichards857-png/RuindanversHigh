import { changeBuilding } from "@/server/building";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Buildings, floors, bathrooms and areas of the school. Reading them is part of /api/state. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await changeBuilding(getDb(), session, await readJson(req)));
});
