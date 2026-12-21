import { getDb } from "@/server/db";
import { handle, json } from "@/server/http";

export const runtime = "nodejs";

/** Is the server up, and does the database answer? Anyone can call this, so it says nothing else. */
export const GET = handle(() => {
  getDb().prepare("SELECT 1 FROM schools LIMIT 1").get();
  return json({ ok: true });
});
