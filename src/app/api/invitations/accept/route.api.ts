import { acceptInvitation } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { getDb } from "@/server/db";
import { browserCookie, checkSameSite, clientAddress, handle, json, readCookie, readJson, sessionCookie } from "@/server/http";
import { BROWSER_COOKIE, rememberBrowser } from "@/server/limits";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  checkSameSite(req);
  const body = await readJson(req);
  const db = getDb();
  const browser = readCookie(req, BROWSER_COOKIE);
  const { membershipId, userId } = acceptInvitation(db, body, { address: clientAddress(req), browser });
  const { token, expiresAt } = createSession(db, membershipId, false);
  return json({ ok: true }, 200, {}, [sessionCookie(req, token, expiresAt), browserCookie(req, rememberBrowser(db, browser, userId))]);
});
