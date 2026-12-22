import { setupLinks } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** Sign-in links for people who were added but have never signed in. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  return json(await setupLinks(getDb(), await requireSession(req), await readJson(req)));
});
