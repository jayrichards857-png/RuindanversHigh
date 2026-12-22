import { parseCommand } from "@/lib/commands";
import { executeCommand } from "@/server/commands";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";
import { resetDemoSchool, withSchool } from "@/server/schools";

export const runtime = "nodejs";

/** Runs one validated, authorized command against the signed-in person's school. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  const cmd = parseCommand(await readJson(req));
  const db = getDb();
  let reset = false;
  let { snapshot } = await withSchool(db, session, (ctx) => {
    const r = executeCommand(ctx, cmd, ctx.session.demo);
    reset = Boolean(r.reset);
    return { world: r.world };
  });
  if (reset) {
    await resetDemoSchool(db, session.schoolId);
    snapshot = (await withSchool(db, session)).snapshot;
  }
  return json({ snapshot });
});
