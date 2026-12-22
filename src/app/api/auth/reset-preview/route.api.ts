import { previewReset } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Who a reset link is for, so people can see it is theirs before typing a password. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  return json(await previewReset(getDb(), await readJson(req), visitor(req)));
});
