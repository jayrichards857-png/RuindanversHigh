import { isObj } from "@/lib/commands";
import { getDb } from "@/server/db";
import { checkSameSite, handle, noteCookie, readJson, signedIn } from "@/server/http";
import { LINK_COOKIE, linkWithPassword } from "@/server/provider-sign-in";

export const runtime = "nodejs";

/** First time with Google for someone who has a password: they type it once, and the two are linked. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const body = await readJson(req);
  const res = await signedIn(req, await linkWithPassword(req, getDb(), isObj(body) ? body.password : undefined));
  res.headers.append("set-cookie", noteCookie(req, LINK_COOKIE, "", 0));
  return res;
});
