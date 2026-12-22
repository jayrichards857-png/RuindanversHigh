import { acceptInvitation } from "@/server/accounts";
import { getDb, inSchool } from "@/server/db";
import { checkSameSite, handle, readJson, signedIn, visitor } from "@/server/http";
import { openSession } from "@/server/sign-in";

export const runtime = "nodejs";

/** Joining a school with a one-time link. Sets the password and signs in. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const db = getDb();
  const v = visitor(req);
  const { schoolId, membershipId, userId, name, email } = await acceptInvitation(db, await readJson(req), v.address);
  const opened = await inSchool(db, schoolId, (t) => openSession(t, { id: userId, name, email, membership_id: membershipId }, "invitation", v));
  return signedIn(req, { ...opened, school: "" });
});
