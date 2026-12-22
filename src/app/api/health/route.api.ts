import { databaseProblems, getDb } from "@/server/db";
import { handle, json } from "@/server/http";

export const runtime = "nodejs";

/** Is the server up, and is the database ready? Anyone can call this, so it says nothing else. The reason goes to the server's log. */
export const GET = handle(async () => {
  try {
    const problems = await databaseProblems(getDb());
    if (!problems.length) return json({ ok: true });
    console.error("[realpass] not ready:", problems.join(" "));
  } catch (e) {
    console.error("[realpass] not ready:", e instanceof Error ? e.message : e);
  }
  return json({ ok: false }, 503);
});
