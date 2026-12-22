import { inviteMember, listInvitations } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle(async (req) => json({ invitations: await listInvitations(getDb(), await requireSession(req)) }));

/** Administrators invite people. The link is shown once; email delivery is not built in. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  const r = await inviteMember(getDb(), session, await readJson(req));
  return json(r, 201);
});
