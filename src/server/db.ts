/**
 * Database access: PostgreSQL, through the `pg` package.
 *
 * The one rule to remember: school records are only reachable inside
 *
 *     inSchool(db, schoolId, async (t) => { ... })
 *
 * It opens a transaction and tells PostgreSQL which school it is for. Row-level
 * security (db/migrations/0001_initial.sql) then shows and accepts only that
 * school's rows. `schoolId` must come from the session, or from the secret in
 * a link. Never from anything the browser says.
 *
 * The app connects as a role that may not read other schools, change tables or
 * delete history (DATABASE_URL). Migrations and backups use the owner
 * (DATABASE_ADMIN_URL), which the running app does not need.
 */
import { Pool, types, escapeLiteral, type PoolClient, type PoolConfig } from "pg";
import { log } from "./log";

types.setTypeParser(20, Number); // BIGINT: our times and counters fit in a JavaScript number

/** The newest file in db/migrations. A test checks that this is up to date. */
export const LATEST_MIGRATION = "0003_operations";

export interface Queryable {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Runs a change and says how many rows it touched. */
  run(sql: string, params?: unknown[]): Promise<number>;
}

/** An open transaction. */
export interface Tx extends Queryable {
  /** The school this transaction may touch, or null for the few tables without one. */
  schoolId: string | null;
  /** Runs f once everything is really saved. Dropped if it isn't. */
  afterCommit(f: () => void): void;
}

export interface Db extends Queryable {
  tx<T>(schoolId: string | null, fn: (t: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function queryable(q: { query: PoolClient["query"] }): Queryable {
  return {
    all: async (sql, params) => (await q.query(sql, params)).rows,
    one: async (sql, params) => (await q.query(sql, params)).rows[0],
    run: async (sql, params) => (await q.query(sql, params)).rowCount ?? 0,
  };
}

export function connect(url: string, options: PoolConfig = {}): Db {
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
    // A stuck query or a forgotten transaction ends by itself instead of blocking a school.
    statement_timeout: 15_000,
    lock_timeout: 5000,
    idle_in_transaction_session_timeout: 15_000,
    application_name: "realpass",
    ...options,
  });
  // A connection that breaks while idle is replaced by the pool. Without a listener it would stop the server.
  pool.on("error", (e) => log.error("database connection lost", e));

  return {
    ...queryable(pool as unknown as { query: PoolClient["query"] }),
    async tx(schoolId, fn) {
      const c = await pool.connect();
      const after: (() => void)[] = [];
      let broken: Error | undefined;
      try {
        await c.query(`BEGIN; SELECT set_config('app.school_id', ${escapeLiteral(schoolId ?? "")}, true)`);
        const out = await fn({ ...queryable(c), schoolId, afterCommit: (f) => void after.push(f) });
        await c.query("COMMIT");
        for (const f of after) f();
        return out;
      } catch (e) {
        await c.query("ROLLBACK").catch((x: Error) => (broken = x));
        throw e;
      } finally {
        c.release(broken); // a connection that couldn't roll back is thrown away, not reused
      }
    },
    close: () => pool.end(),
  };
}

const isTx = (d: Db | Tx): d is Tx => "schoolId" in d;

/**
 * Runs fn in a transaction for one school: everything in it is saved, or
 * nothing is. Called with an open transaction, it joins it, but only for the
 * same school.
 */
export function inSchool<T>(db: Db | Tx, schoolId: string, fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!schoolId) throw new Error("inSchool needs a school");
  if (!isTx(db)) return db.tx(schoolId, fn);
  if (db.schoolId !== schoolId) throw new Error("A transaction for one school cannot be used for another");
  return fn(db);
}

/**
 * Takes a school's turn: until this transaction ends, no other request (on
 * any server) can change that school. Every change starts with this, so two
 * requests can never both load the same copy and overwrite each other.
 */
export async function lockSchool(t: Tx) {
  await t.one("SELECT 1 FROM schools WHERE id = $1 FOR NO KEY UPDATE", [t.schoolId]);
}

/* ------------------------------ Connection ------------------------------ */

const g = globalThis as unknown as { __realpassDb?: { url: string; db: Db } };

/** Everything that would make this connection unsafe in production, in plain words. Empty means fine. */
export function connectionProblems(url: string | undefined, env = process.env): string[] {
  if (!url) return ["DATABASE_URL is not set. See \"Set up the database\" in README.md."];
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return ["DATABASE_URL is not a valid address. It looks like postgresql://user:password@host:5432/realpass"];
  }
  if (env.NODE_ENV !== "production") return [];
  const out: string[] = [];
  const mode = u.searchParams.get("sslmode");
  // A name without a dot is another container on the same private network.
  const local = !u.hostname.includes(".") || /^127\./.test(u.hostname) || env.DATABASE_PRIVATE_NETWORK === "yes";
  if (!local && mode !== "verify-full") out.push("The database is on another machine, so the connection must be encrypted and checked: add ?sslmode=verify-full to DATABASE_URL.");
  return out;
}

/** The process-wide connection pool (kept across hot reloads in development). */
export function getDb(): Db {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  if (!g.__realpassDb || g.__realpassDb.url !== url) {
    const problems = connectionProblems(url);
    if (problems.length) throw new Error(problems.join(" "));
    g.__realpassDb = { url, db: connect(url) };
  }
  return g.__realpassDb.db;
}

export async function closeDb() {
  const open = g.__realpassDb;
  g.__realpassDb = undefined;
  await open?.db.close();
}

/** What is wrong with the database itself, if anything: not migrated, or the app has more power than it should. */
export async function databaseProblems(db: Db): Promise<string[]> {
  const out: string[] = [];
  const role = await db.one<{ name: string; strong: boolean; owner: boolean }>(
    `SELECT current_user AS name, (rolsuper OR rolbypassrls) AS strong,
            EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user) AS owner
       FROM pg_roles WHERE rolname = current_user`,
  );
  if (role?.strong || role?.owner) out.push(`The app is connected as "${role.name}", which can read every school. Use the limited role in DATABASE_URL and keep the owner in DATABASE_ADMIN_URL.`);
  const ready = await db.one<{ t: string | null }>("SELECT to_regclass('public.schema_migrations')::text AS t");
  const done = ready?.t ? (await db.all<{ id: string }>("SELECT id FROM schema_migrations")).map((r) => r.id) : [];
  if (!done.includes(LATEST_MIGRATION)) out.push("The database is not up to date. Run: npm run db:migrate");
  return out;
}

/** True when the database is unreachable, overloaded or was busy for too long: trying again later can work. */
export function isBusy(e: unknown): boolean {
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  return /^(55P03|40001|40P01|57014|57P0[1-3]|53\d{3}|08\d{3}|25P03|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT)$/.test(code ?? "") || /timeout exceeded when trying to connect|Connection terminated/.test(message ?? "");
}

/**
 * JSON for a JSONB column. PostgreSQL refuses two things JavaScript allows in
 * text: the NUL character and half of an emoji (text cut in the wrong place).
 * Both become "\uFFFD" instead of failing the save.
 */
export const toJson = (v: unknown) => JSON.stringify(v).replace(/(\\\\)|\\u(?:0000|d[89a-f][0-9a-f]{2})/gi, (m, backslash) => (backslash ? m : "\uFFFD"));
