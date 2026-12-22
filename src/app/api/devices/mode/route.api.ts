import { getDb } from "@/server/db";
import { setDeviceMode } from "@/server/devices";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Test mode on or off. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await setDeviceMode(getDb(), session, await readJson(req)));
});
