import { twoStepAction } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Turns your own two-step sign-in on or off, or makes new recovery codes. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req, { beforeTwoStep: true });
  return json(await twoStepAction(getDb(), session, await readJson(req), visitor(req)));
});
