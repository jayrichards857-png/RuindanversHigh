import { acceptInvitation } from "@/server/accounts";
import { createSession, throttle } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, clientKey, handle, json, readJson, sessionCookie } from "@/server/http";
import { HttpError } from "@/server/schools";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  checkSameSite(req);
  if (!throttle(`accept|${clientKey(req)}`)) throw new HttpError(429, "Too many attempts. Wait 15 minutes and try again.");
  const db = getDb();
  const membershipId = acceptInvitation(db, await readJson(req));
  const { token, expiresAt } = createSession(db, membershipId, false);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(req, token, expiresAt) });
});
