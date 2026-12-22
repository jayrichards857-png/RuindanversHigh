import { endSessions } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Ends one of your sign-ins ({ id }), or all the others. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json({ ended: await endSessions(getDb(), session, await readJson(req)) });
});
