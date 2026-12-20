import { isObj, str } from "@/lib/commands";
import { revokeInvitation } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { HttpError } from "@/server/schools";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = requireSession(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new HttpError(400, "Request body must be an object.");
  revokeInvitation(getDb(), session, str(body, "id", { max: 80 })!);
  return json({ ok: true });
});
