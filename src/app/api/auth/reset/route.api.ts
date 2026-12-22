import { resetPassword } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, clearCookie, handle, json, readJson, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Sets a new password with a one-time link. Does not sign in. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const done = await resetPassword(getDb(), await readJson(req), visitor(req));
  return json(done, 200, { "set-cookie": clearCookie(req) });
});
