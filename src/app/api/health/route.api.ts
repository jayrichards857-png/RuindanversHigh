import { databaseProblems, getDb } from "@/server/db";
import { handle, json } from "@/server/http";
import { log } from "@/server/log";

export const runtime = "nodejs";

/** Is the server up, and is the database ready? Anyone can call this, so it says nothing else. The reason goes to the server's log. */
export const GET = handle(async () => {
  try {
    const problems = await databaseProblems(getDb());
    if (!problems.length) return json({ ok: true });
    log.error("not ready", new Error(problems.join(" ")));
  } catch (e) {
    log.error("not ready", e);
  }
  return json({ ok: false }, 503);
});
