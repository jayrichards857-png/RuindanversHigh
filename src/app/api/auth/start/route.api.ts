import { isObj, oneOf, str, ValidationError } from "@/lib/commands";
import { getDb } from "@/server/db";
import { checkSameSite, clientAddress, handle, json, noteCookie, readJson } from "@/server/http";
import { takeByAddress } from "@/server/limits";
import { FLOW_COOKIE, FLOW_MINUTES } from "@/server/oidc";
import { startSignIn } from "@/server/provider-sign-in";

export const runtime = "nodejs";

/** Signing in with Google or Clever: answers with the address to go to. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const body = await readJson(req);
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const provider = oneOf(body, "provider", ["google", "clever"] as const)!;
  const code = str(body, "code", { max: 40 })!.toUpperCase();
  await takeByAddress(getDb(), "provider", clientAddress(req), "Too many sign-in attempts from this network.");
  const { url, cookie } = await startSignIn(getDb(), provider, code);
  return json({ url }, 200, {}, [noteCookie(req, FLOW_COOKIE, cookie, FLOW_MINUTES)]);
});
