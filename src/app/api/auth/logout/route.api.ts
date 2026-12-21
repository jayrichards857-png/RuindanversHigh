import { recordAccess } from "@/server/access-log";
import { deleteSession } from "@/server/auth";
import { getDb } from "@/server/db";
import { checkSameSite, clearCookie, clientAddress, currentSession, handle, json } from "@/server/http";

export const runtime = "nodejs";

export const POST = handle((req) => {
  checkSameSite(req);
  const s = currentSession(req);
  if (s) {
    deleteSession(getDb(), s.tokenHash);
    if (!s.demo) recordAccess(getDb(), s.schoolId, "sign-out", { actor: s.userName, target: s.userName, address: clientAddress(req) });
  }
  return json({ ok: true }, 200, { "set-cookie": clearCookie(req) });
});
