/**
 * One-time move from the old SQLite file to PostgreSQL.
 *
 *   npm run db:import-sqlite -- ./data/realpass.db
 *
 * Copies real schools with everything they hold. Demo schools are not copied
 * (they are recreated fresh). The SQLite file is only read, never changed.
 * Everybody has to sign in again; passwords keep working.
 *
 * Accounts used to be shared between schools. Now each school has its own, so
 * someone who belonged to two schools gets two accounts with the same password.
 *
 * Runs as the database owner in one transaction: all of it arrives, or nothing.
 */
import type { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import { toJson } from "@/server/db";

type Row = Record<string, unknown>;

export async function importSqlite(from: DatabaseSync, adminUrl: string): Promise<Record<string, number>> {
  const has = (table: string) => Boolean(from.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
  const to = new Client({ connectionString: adminUrl });
  await to.connect();
  const counts: Record<string, number> = {};
  try {
    await to.query("BEGIN");
    const real = (from.prepare("SELECT * FROM schools WHERE is_demo = 0").all() as Row[]).map((r) => ({ ...r, is_demo: false }));
    const ids = real.map((s) => (s as Row).id as string);
    const marks = ids.map(() => "?").join(", ") || "NULL";
    const read = (table: string, order = "rowid") => (has(table) ? (from.prepare(`SELECT * FROM ${table} WHERE school_id IN (${marks}) ORDER BY ${order}`).all(...ids) as Row[]) : []);

    const write = async (table: string, rows: Row[]) => {
      counts[table] = rows.length;
      if (!rows.length) return;
      const known = (await to.query<{ name: string; type: string }>("SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_identity = 'NO'", [table])).rows;
      const cols = known.filter((c) => c.name in rows[0]);
      for (const r of rows) for (const c of cols) if (c.type === "jsonb" && typeof r[c.name] === "string") r[c.name] = JSON.parse(r[c.name] as string);
      // 500 at a time keeps memory use flat for large schools.
      for (let i = 0; i < rows.length; i += 500) {
        await to.query(
          `INSERT INTO ${table} (${cols.map((c) => c.name).join(", ")}) SELECT ${cols.map((c) => c.name).join(", ")}
             FROM ROWS FROM (jsonb_to_recordset($1::jsonb) AS (${cols.map((c) => `${c.name} ${c.type}`).join(", ")})) WITH ORDINALITY ORDER BY ordinality`,
          [toJson(rows.slice(i, i + 500))],
        );
      }
    };

    await write("schools", real);
    // One account per school. The first school keeps the account's old id, so history entries still point at it.
    const members = read("memberships");
    const accounts = new Map((from.prepare("SELECT * FROM users WHERE is_demo = 0").all() as Row[]).map((u) => [u.id as string, u]));
    const seen = new Set<string>();
    const newIds = new Map<string, string>();
    const users: Row[] = [];
    for (const m of members) {
      const old = m.user_id as string;
      const u = accounts.get(old)!;
      const id = seen.has(old) ? `${old}_${String(m.school_id).slice(-6)}` : old;
      seen.add(old);
      newIds.set(`${m.school_id}|${old}`, id);
      users.push({ ...u, id, school_id: m.school_id, email: (u.email as string).toLowerCase(), is_demo: false });
      m.user_id = id;
    }
    await write("users", users);
    await write("teachers", read("teachers"));
    await write("students", read("students").map((s) => ({ ...s, teacher_id: s.teacher_id || null })));
    await write("memberships", members);
    await write("invitations", read("invitations").map((r) => ({ ...r, email: String(r.email).toLowerCase() })));
    for (const table of ["destinations", "school_settings", "school_runtime", "passes", "alerts", "announcements", "activity_events", "student_exceptions", "chat_messages", "coverage", "occupancy_events", "devices", "audit_events"]) await write(table, read(table));
    await write("access_events", read("access_events", "id"));
    await write("user_state", read("user_state").flatMap((r) => (newIds.has(`${r.school_id}|${r.user_id}`) ? [{ ...r, user_id: newIds.get(`${r.school_id}|${r.user_id}`) }] : [])));
    await to.query("COMMIT");
    return counts;
  } catch (e) {
    await to.query("ROLLBACK");
    throw e;
  } finally {
    await to.end();
  }
}
