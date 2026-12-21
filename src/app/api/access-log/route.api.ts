import { getDb } from "@/server/db";
import { listAccess } from "@/server/access-log";
import { handle, json, requireSession } from "@/server/http";
import { HttpError } from "@/server/schools";

export const runtime = "nodejs";

/** Who can get in, and who tried. Administrators only, and only their own school. */
export const GET = handle((req) => {
  const before = new URL(req.url).searchParams.get("before");
  if (before !== null && !/^\d{1,15}$/.test(before)) throw new HttpError(400, "before must be a number.");
  return json(listAccess(getDb(), requireSession(req), before === null ? undefined : Number(before)));
});
