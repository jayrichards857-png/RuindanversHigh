import { changePassword } from "@/server/account";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession, visitor } from "@/server/http";

export const runtime = "nodejs";

/** Changes your own password. Signs you out everywhere else. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  await changePassword(getDb(), session, await readJson(req), visitor(req));
  return json({ ok: true });
});
