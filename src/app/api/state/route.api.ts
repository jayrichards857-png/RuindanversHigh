import { getDb } from "@/server/db";
import { handle, json, requireSession } from "@/server/http";
import { withSchool } from "@/server/schools";

export const runtime = "nodejs";

/** The signed-in person's view of their own school, brought up to date. */
export const GET = handle((req) => {
  const session = requireSession(req);
  const { snapshot } = withSchool(getDb(), session);
  return json({ snapshot });
});
