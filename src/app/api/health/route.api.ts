import { getDb } from "@/server/db";
import { handle, json } from "@/server/http";

export const runtime = "nodejs";

/** Liveness check: the server is up and the database opens. */
export const GET = handle(() => {
  const db = getDb();
  const row = db.prepare("SELECT sqlite_version() AS v, (SELECT COUNT(*) FROM schools) AS schools").get() as { v: string; schools: number };
  return json({ ok: true, database: "sqlite", sqlite: row.v, schools: row.schools });
});
