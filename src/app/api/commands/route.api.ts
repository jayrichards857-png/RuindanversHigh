import { parseCommand } from "@/lib/commands";
import { executeCommand } from "@/server/commands";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { getSchool } from "@/server/repo";
import { resetDemoSchool, withSchool } from "@/server/schools";

export const runtime = "nodejs";

/** Runs one validated, authorized command against the signed-in person's school. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = requireSession(req);
  const cmd = parseCommand(await readJson(req));
  const db = getDb();
  const isDemo = Boolean(getSchool(db, session.schoolId)?.is_demo);
  let reset = false;
  let { snapshot } = withSchool(db, session, (ctx) => {
    const r = executeCommand(ctx, cmd, isDemo);
    reset = Boolean(r.reset);
    return { world: r.world };
  });
  if (reset) {
    resetDemoSchool(db, session.schoolId);
    snapshot = withSchool(db, session).snapshot;
  }
  return json({ snapshot });
});
