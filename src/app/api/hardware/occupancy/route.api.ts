import { ingestHardware } from "@/server/accounts";
import { getDb } from "@/server/db";
import { handle, json, readJson } from "@/server/http";

export const runtime = "nodejs";

/**
 * Anonymous doorway counts from approved hardware (machine-to-machine).
 *   Authorization: Bearer rpd_...
 *   { "facilityId": "b2-girls", "events": [{ "direction": "entry", "at": 1767890000000 }] }
 * Directions and times only. No images, video, names or identifiers.
 */
export const POST = handle(async (req) => {
  const auth = req.headers.get("authorization");
  const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  return json(await ingestHardware(getDb(), bearer, await readJson(req)));
});
