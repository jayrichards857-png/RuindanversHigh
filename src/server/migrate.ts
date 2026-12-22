/**
 * Applies db/migrations/*.sql in order, once each. Run by `npm run db:migrate`
 * with the database owner (DATABASE_ADMIN_URL), never by the running app.
 */
import { readFileSync, readdirSync } from "node:fs";
import { Client, escapeIdentifier, escapeLiteral } from "pg";

const FOLDER = new URL("../../db/migrations/", import.meta.url);

export const migrationIds = () => readdirSync(FOLDER).filter((f) => f.endsWith(".sql")).sort().map((f) => f.slice(0, -4));

/**
 * Returns the ones it applied. Each runs in its own transaction: if one fails,
 * the database stays as it was before that file.
 *
 * `appUrl` is the app's own DATABASE_URL. Its user is created (with that
 * password) if it doesn't exist, and gets the limited role.
 */
export async function migrate(adminUrl: string, appUrl?: string): Promise<string[]> {
  const c = new Client({ connectionString: adminUrl, application_name: "realpass-migrate" });
  await c.connect();
  try {
    // Only one migration at a time, however many servers are being deployed.
    await c.query("SELECT pg_advisory_lock(hashtext('realpass-migrate'))");
    await prepareRoles(c, appUrl);
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)");
    const done = new Set((await c.query<{ id: string }>("SELECT id FROM schema_migrations")).rows.map((r) => r.id));
    const applied: string[] = [];
    for (const id of migrationIds()) {
      if (done.has(id)) continue;
      await c.query("BEGIN");
      try {
        await c.query(readFileSync(new URL(`${id}.sql`, FOLDER), "utf8"));
        await c.query("INSERT INTO schema_migrations (id, applied_at) VALUES ($1, $2)", [id, Date.now()]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`Migration ${id} failed and was undone: ${(e as Error).message}`, { cause: e });
      }
      applied.push(id);
    }
    return applied;
  } finally {
    await c.end();
  }
}

/** The limited role, and the app's own login with it. Roles belong to the whole PostgreSQL server, not to one database. */
export async function prepareRoles(c: Client, appUrl?: string) {
  await quietly(c, "CREATE ROLE realpass_app NOLOGIN");
  if (appUrl) await ensureLogin(c, new URL(appUrl));
}

/** Creates a role unless it exists already (roles are shared by every database on the server). */
async function quietly(c: Client, sql: string): Promise<boolean> {
  try {
    await c.query(sql);
    return true;
  } catch (e) {
    if (["42710", "23505"].includes((e as { code?: string }).code ?? "")) return false;
    throw e;
  }
}

/** False only when PostgreSQL refuses this user or password. Any other problem shows up later, with its own message. */
async function canSignIn(app: URL): Promise<boolean> {
  const c = new Client({ connectionString: app.href, connectionTimeoutMillis: 5000 });
  try {
    await c.connect();
    return true;
  } catch (e) {
    return !["28P01", "28000"].includes((e as { code?: string }).code ?? "");
  } finally {
    await c.end().catch(() => {});
  }
}

async function ensureLogin(c: Client, app: URL) {
  const user = decodeURIComponent(app.username);
  const owner = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0].u;
  if (!user || user === owner) throw new Error("DATABASE_URL and DATABASE_ADMIN_URL must use different users. The app must not be the owner.");
  const password = escapeLiteral(decodeURIComponent(app.password));
  const created = await quietly(c, `CREATE ROLE ${escapeIdentifier(user)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${password}`);
  // It exists, but the password in DATABASE_URL is a new one (or it could not sign in at all): that one counts from now on.
  if (!created && !(await canSignIn(app))) await c.query(`ALTER ROLE ${escapeIdentifier(user)} LOGIN PASSWORD ${password}`);
  const member = (await c.query("SELECT pg_has_role($1, 'realpass_app', 'MEMBER') AS ok", [user])).rows[0].ok as boolean;
  if (!member) await c.query(`GRANT realpass_app TO ${escapeIdentifier(user)}`);
}
