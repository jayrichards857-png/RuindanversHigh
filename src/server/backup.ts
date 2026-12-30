/**
 * Encrypted backups of the whole database, and restoring them.
 *
 * A backup is one file: pg_dump's own format, preceded by a list of how many
 * rows each table had at that exact moment, all encrypted with AES-256-GCM
 * and REALPASS_BACKUP_KEY. The key is not in the file. Keep a copy of it
 * somewhere other than the backups: without it they can't be opened.
 *
 *   "RPBACKUP1\n" | 12-byte nonce | encrypted( length | list | pg_dump ) | 16-byte seal
 *
 * Runs with the database owner, from the command line only.
 */
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client, escapeIdentifier } from "pg";
import { LATEST_MIGRATION } from "./db";
import { prepareRoles } from "./migrate";

const MAGIC = Buffer.from("RPBACKUP1\n");
const HEAD = MAGIC.length + 12;
const SEAL = 16;
const DAY = 24 * 60 * 60_000;
const NAME = /^realpass-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})\.backup$/;

export interface Manifest {
  takenAt: number;
  migration: string;
  rows: Record<string, number>;
}

function backupKey(): Buffer {
  const key = Buffer.from(process.env.REALPASS_BACKUP_KEY?.trim() ?? "", "base64");
  if (key.length !== 32) throw new Error("REALPASS_BACKUP_KEY is not set (32 random bytes, base64). Make one with: npm run keys:new");
  return key;
}

/** Connection settings for PostgreSQL's own tools. In the environment, not the command line, where other users could read the password. */
function toolEnv(url: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  const mode = u.searchParams.get("sslmode");
  const root = u.searchParams.get("sslrootcert");
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PGHOST: decodeURIComponent(u.hostname),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    ...(mode ? { PGSSLMODE: mode, PGSSLROOTCERT: root ?? "system" } : {}),
  } as unknown as NodeJS.ProcessEnv;
}

/** Starts pg_dump or pg_restore. `done` settles when it ends, with its own words if it failed. */
function tool(name: "pg_dump" | "pg_restore", args: string[], url: string) {
  const p = spawn(name, args, { env: toolEnv(url), stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  p.stderr.on("data", (d) => (said = (said + d).slice(-2000)));
  const done = new Promise<void>((ok, fail) => {
    p.on("error", (e) => fail((e as NodeJS.ErrnoException).code === "ENOENT" ? new Error(`${name} is not installed. Install the PostgreSQL client tools, the same version as the database or newer.`) : e));
    p.on("close", (code) => (code === 0 ? ok() : fail(new Error(`${name} failed: ${said.trim() || `code ${code}`}`))));
  });
  done.catch(() => {}); // reported by whoever awaits it
  return { ...p, stdin: p.stdin!, stdout: p.stdout!, done };
}

async function countRows(c: Client): Promise<Record<string, number>> {
  const tables = (await c.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows;
  const out: Record<string, number> = {};
  for (const { t } of tables) out[t] = Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${escapeIdentifier(t)}`)).rows[0].n);
  return out;
}

/** Writes one backup into `dir` and returns its path. */
export async function createBackup(adminUrl: string, dir: string, now = new Date()): Promise<{ file: string; bytes: number; manifest: Manifest }> {
  const key = backupKey();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `realpass-${now.toISOString().slice(0, 19).replaceAll(":", "-")}.backup`);
  const part = `${file}.part`;
  const c = new Client({ connectionString: adminUrl, application_name: "realpass-backup" });
  await c.connect();
  try {
    // The row counts and pg_dump look at the same moment, whatever people do meanwhile.
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot = (await c.query<{ s: string }>("SELECT pg_export_snapshot() AS s")).rows[0].s;
    const migration = (await c.query<{ id: string }>("SELECT max(id) AS id FROM schema_migrations")).rows[0].id;
    const manifest: Manifest = { takenAt: now.getTime(), migration, rows: await countRows(c) };
    const list = Buffer.from(JSON.stringify(manifest));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(list.length);

    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(MAGIC);
    const out = createWriteStream(part, { mode: 0o600, flags: "wx" });
    out.write(Buffer.concat([MAGIC, nonce]));
    const dump = tool("pg_dump", ["--format=custom", "--no-owner", `--snapshot=${snapshot}`], adminUrl);
    const body = new PassThrough();
    body.write(Buffer.concat([length, list]));
    await Promise.all([
      pipeline(body, cipher, out, { end: false }),
      // An incomplete dump must never be sealed as a good one: wait for pg_dump's verdict first.
      pipeline(dump.stdout, body, { end: false }).then(() => dump.done).then(() => body.end(), (e) => body.destroy(e)),
    ]);
    await new Promise<void>((ok, fail) => out.end(cipher.getAuthTag(), (e?: Error | null) => (e ? fail(e) : ok())));
    await rename(part, file);
    return { file, bytes: (await stat(file)).size, manifest };
  } finally {
    await rm(part, { force: true });
    await c.end();
  }
}

/** Decrypts a file. Nothing comes out unless `check` has passed over the whole file first. */
async function decrypting(file: string): Promise<{ stream: Readable; size: number }> {
  const key = backupKey();
  const size = (await stat(file)).size;
  const f = await open(file);
  const head = Buffer.alloc(HEAD);
  const seal = Buffer.alloc(SEAL);
  await f.read(head, 0, HEAD, 0);
  await f.read(seal, 0, SEAL, Math.max(0, size - SEAL));
  await f.close();
  if (size < HEAD + SEAL || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(`${file} is not a HallTempo backup.`);
  const plain = () => {
    const d = createDecipheriv("aes-256-gcm", key, head.subarray(MAGIC.length)).setAAD(MAGIC).setAuthTag(seal);
    return createReadStream(file, { start: HEAD, end: size - SEAL - 1 }).on("error", (e) => d.destroy(e)).pipe(d);
  };
  // First pass: is every byte what was written? Damaged or changed files stop here.
  try {
    for await (const chunk of plain()) void chunk;
  } catch {
    throw new Error(`${file} is damaged, was changed, or was made with a different REALPASS_BACKUP_KEY.`);
  }
  return { stream: plain(), size };
}

/** Splits the list at the start from the dump that follows. */
function splitter(onManifest: (m: Manifest) => void) {
  let head: Buffer | null = Buffer.alloc(0);
  return new Transform({
    transform(chunk: Buffer, _e, done: TransformCallback) {
      if (!head) return done(null, chunk);
      head = Buffer.concat([head, chunk]);
      if (head.length < 4 || head.length < 4 + head.readUInt32BE(0)) return done();
      const end = 4 + head.readUInt32BE(0);
      onManifest(JSON.parse(head.subarray(4, end).toString("utf8")) as Manifest);
      const rest = head.subarray(end);
      head = null;
      done(null, rest);
    },
  });
}

/**
 * Restores a backup into an EMPTY database, then compares every table with
 * the list in the file. It never overwrites a database that has tables.
 */
export async function restoreBackup(file: string, targetUrl: string, appUrl?: string): Promise<Manifest> {
  const { stream } = await decrypting(file);
  const c = new Client({ connectionString: targetUrl, application_name: "realpass-restore" });
  await c.connect();
  try {
    if (Object.keys(await countRows(c)).length) throw new Error("That database already has tables. Restore into a new, empty one.");
    await prepareRoles(c, appUrl); // the file refers to the app's role; roles are not part of a backup
    let manifest: Manifest | undefined;
    const restore = tool("pg_restore", ["--no-owner", "--exit-on-error", "--single-transaction", "--dbname", new URL(targetUrl).pathname.slice(1)], targetUrl);
    // If pg_restore gives up early the pipe breaks; its own message explains more than "broken pipe".
    await Promise.all([pipeline(stream, splitter((m) => (manifest = m)), restore.stdin).catch(() => {}), restore.done]);
    const problems = await compare(c, manifest!);
    if (problems.length) throw new Error(`The restored database is not complete: ${problems.join("; ")}`);
    return manifest!;
  } finally {
    await c.end();
  }
}

async function compare(c: Client, m: Manifest): Promise<string[]> {
  const now = await countRows(c);
  const out = Object.keys({ ...m.rows, ...now }).filter((t) => now[t] !== m.rows[t]).map((t) => `${t} has ${now[t] ?? "no"} rows, expected ${m.rows[t] ?? "none"}`);
  // The rules that keep schools apart must come back too, not only the rows.
  const open = (await c.query<{ t: string }>(
    `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind = 'r' AND NOT c.relrowsecurity AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'school_id')`,
  )).rows;
  return [...out, ...open.map((r) => `${r.t} is not protected`)];
}

/** Restores a backup into a temporary database, checks it, and removes that database again. */
export async function checkBackup(file: string, adminUrl: string): Promise<{ manifest: Manifest; seconds: number }> {
  const name = `realpass_check_${randomBytes(5).toString("hex")}`;
  const c = new Client({ connectionString: adminUrl, application_name: "realpass-check" });
  await c.connect();
  const from = Date.now();
  try {
    await c.query(`CREATE DATABASE ${name}`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const manifest = await restoreBackup(file, url.href);
    if (manifest.migration > LATEST_MIGRATION) throw new Error("The backup comes from a newer version of HallTempo than this one.");
    return { manifest, seconds: Math.round((Date.now() - from) / 100) / 10 };
  } finally {
    await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await c.end();
  }
}

export async function listBackups(dir: string): Promise<{ file: string; at: number }[]> {
  const names = await readdir(dir).catch(() => []);
  return names
    .map((n) => ({ n, m: NAME.exec(n) }))
    .filter((x) => x.m)
    .map((x) => ({ file: join(dir, x.n), at: Date.parse(`${x.m![1].replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3")}Z`) }))
    .sort((a, b) => b.at - a.at);
}

/** Deletes backups older than `days`, but always keeps the newest three. Only touches files with a backup's name. */
export async function pruneBackups(dir: string, days: number, now = Date.now()): Promise<string[]> {
  const old = (await listBackups(dir)).slice(3).filter((b) => b.at < now - days * DAY);
  for (const b of old) await rm(b.file);
  return old.map((b) => b.file);
}
