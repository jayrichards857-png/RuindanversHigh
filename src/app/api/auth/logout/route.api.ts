import { recordAccess } from "@/server/access-log";
import { deleteSession } from "@/server/auth";
import { getDb, inSchool } from "@/server/db";
import { checkSameSite, clearCookie, clientAddress, currentSession, handle, json } from "@/server/http";

export const runtime = "nodejs";

export const POST = handle(async (req) => {
  checkSameSite(req);
  const s = await currentSession(req);
  if (s) {
    await inSchool(getDb(), s.schoolId, async (t) => {
      await deleteSession(t, s);
      if (!s.demo) await recordAccess(t, "sign-out", { actor: s.userName, target: s.userName, address: clientAddress(req) });
    });
  }
  return json({ ok: true }, 200, { "set-cookie": clearCookie(req) });
});
