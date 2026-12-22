import { memberAction } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Administrators helping someone who is locked out: reset link, sign out everywhere, or two-step sign-in off. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await memberAction(getDb(), session, await readJson(req), visitor(req)));
});
