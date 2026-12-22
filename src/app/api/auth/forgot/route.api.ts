import { forgotPassword } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Emails a reset link. Always gives the same answer, whether or not the account exists. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  await forgotPassword(getDb(), await readJson(req), visitor(req));
  return json({ ok: true });
});
