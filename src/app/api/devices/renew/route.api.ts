import { isObj, str } from "@/lib/commands";
import { getDb } from "@/server/db";
import { renewDevice } from "@/server/devices";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { HttpError } from "@/server/errors";

export const runtime = "nodejs";

/** A new key for a doorway sensor, or a new sign-up code for a gateway. Shown once. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  return json(await renewDevice(getDb(), session, str(body, "id", { max: 80 })!), 201);
});
