/**
 * Database access. RealPass uses SQLite through Node's built-in `node:sqlite`
 * module (Node 22.13 or newer), so the backend needs no extra package and no
 * external service. The database is one file (DATABASE_PATH), which must live
 * on persistent storage in production.
 *
 * All calls are synchronous. A request loads, changes and saves a school
 * inside one transaction without awaiting anything, so requests in the same
 * process never interleave. BEGIN IMMEDIATE takes the write lock before the
 * load, so a second server process waits its turn and then loads the result
 * of the first (see withSchool in schools.ts).
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./migrations";

export type Db = DatabaseSync;

const g = globalThis as unknown as { __realpassDb?: { path: string; db: DatabaseSync } };

export function databasePath(): string {
  const p = process.env.DATABASE_PATH?.trim();
  if (p && p.startsWith(":")) return p;
  // Resolved at run time; turbopackIgnore keeps the build from tracing the whole project.
  return resolve(/* turbopackIgnore: true */ process.cwd(), p || "data/realpass.db");
}

export function openDb(path = databasePath()): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (path !== ":memory:") switchToWal(db);
  migrate(db);
  return db;
}

/**
 * Write-ahead logging lets readers and a writer work at the same time. SQLite
 * does not apply busy_timeout to this switch, so when several servers open a
 * new database together the later ones have to try again themselves.
 */
function switchToWal(db: DatabaseSync) {
  const giveUpAt = Date.now() + 5000;
  for (;;) {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
      return;
    } catch (e) {
      if (!isBusy(e) || Date.now() > giveUpAt) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); // pause 20 ms
    }
  }
}

/** The process-wide connection (kept across hot reloads in development). */
export function getDb(): DatabaseSync {
  const path = databasePath();
  if (!g.__realpassDb || g.__realpassDb.path !== path) g.__realpassDb = { path, db: openDb(path) };
  return g.__realpassDb.db;
}

/** For tests: use this connection instead of opening DATABASE_PATH. */
export function setDb(db: DatabaseSync, path = ":test:") {
  g.__realpassDb = { path, db };
  process.env.DATABASE_PATH = path;
}

/** Applies pending migrations. Everything happens under the write lock, so servers starting together don't apply one twice. */
export function migrate(db: DatabaseSync): string[] {
  return tx(db, () => {
    db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);");
    const done = new Set((db.prepare("SELECT id FROM schema_migrations").all() as { id: string }[]).map((r) => r.id));
    const applied: string[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(m.id, Date.now());
      applied.push(m.id);
    }
    return applied;
  });
}

const waiting = new WeakMap<DatabaseSync, (() => void)[]>();

/**
 * Runs fn in a write transaction: everything in it is saved, or nothing is.
 * Calls inside another tx join it. fn must be synchronous.
 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  const after: (() => void)[] = [];
  waiting.set(db, after);
  let out: T;
  try {
    out = fn();
    if (out instanceof Promise) throw new Error("Transactions must be synchronous");
    db.exec("COMMIT");
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  } finally {
    waiting.delete(db);
  }
  for (const f of after) f();
  return out;
}

/** Runs f once the current transaction is really saved (now, if there is none). Dropped if it fails. */
export function afterCommit(db: DatabaseSync, f: () => void) {
  const list = waiting.get(db);
  if (list) list.push(f);
  else f();
}

/** True when another process held the database for longer than busy_timeout. */
export function isBusy(e: unknown): boolean {
  const code = (e as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && (code & 0xff) === 5;
}
