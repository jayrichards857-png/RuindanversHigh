import { changeCameras, listCameras } from "@/server/cameras";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle(async (req) => json(await listCameras(getDb(), await requireSession(req))));

/** Confirm what a camera shows, switch uses on or off, or go back to an earlier setup. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await changeCameras(getDb(), session, await readJson(req, 256 * 1024)));
});
