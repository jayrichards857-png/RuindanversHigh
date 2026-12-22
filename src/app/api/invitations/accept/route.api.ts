import { acceptInvitation } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { getDb, inSchool } from "@/server/db";
import { browserCookie, checkSameSite, clientAddress, handle, json, readCookie, readJson, sessionCookie } from "@/server/http";
import { BROWSER_COOKIE, rememberBrowser } from "@/server/limits";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  checkSameSite(req);
  const db = getDb();
  const { schoolId, membershipId, userId } = await acceptInvitation(db, await readJson(req), clientAddress(req));
  const { session, browser } = await inSchool(db, schoolId, async (t) => ({ session: await createSession(t, membershipId, false), browser: await rememberBrowser(t, readCookie(req, BROWSER_COOKIE), userId) }));
  return json({ ok: true }, 200, {}, [sessionCookie(req, session.token, session.expiresAt), browserCookie(req, browser)]);
});
