import { isObj, oneOf, ValidationError } from "@/lib/commands";
import { confirmIdentity } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";
import { unlinkOwn } from "@/server/provider-sign-in";

export const runtime = "nodejs";

/** Stop signing in to your own account with Google or Clever. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const provider = oneOf(body, "provider", ["google", "clever"] as const)!;
  await confirmIdentity(getDb(), session, body.password, visitor(req));
  await unlinkOwn(getDb(), session, provider);
  return json({ ok: true });
});
