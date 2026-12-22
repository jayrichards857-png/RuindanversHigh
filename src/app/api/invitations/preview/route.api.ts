import { isObj, str } from "@/lib/commands";
import { previewInvitation } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, clientAddress, handle, json, readJson } from "@/server/http";
import { HttpError } from "@/server/errors";

export const runtime = "nodejs";

/** Shows which school and role an invitation is for (token in the body, not the URL). */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  return json(await previewInvitation(getDb(), str(body, "token", { max: 200 })!, clientAddress(req)));
});
