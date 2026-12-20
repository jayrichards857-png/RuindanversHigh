import { inviteMember, listInvitations } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle((req) => json({ invitations: listInvitations(getDb(), requireSession(req)) }));

/** Administrators invite people. The link is shown once; email delivery is not built in. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = requireSession(req);
  const r = inviteMember(getDb(), session, await readJson(req));
  return json(r, 201);
});
