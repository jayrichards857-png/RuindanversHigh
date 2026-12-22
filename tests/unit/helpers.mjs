// Shared by the server tests: real route handlers, a real PostgreSQL database,
// fictional schools. Nothing is mocked.
//
// TEST_DATABASE_URL is the owner of a PostgreSQL server for tests only. Each
// test file gets its own new database there, which is deleted at the end.
import { randomBytes } from "node:crypto";
import { Client } from "pg";

export { mailCatcher } from "../mail-catcher.mjs";
export const PASSWORD = "correct-horse-9";
const OWNER = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres-dev@localhost:5432/postgres";
const APP_USER = "realpass_test";
const ROUTES = {
  login: "auth/login", logout: "auth/logout", accept: "invitations/accept", preview: "invitations/preview", invite: "invitations",
  revokeInvite: "invitations/revoke", members: "members", removeMember: "members/remove", devices: "devices", revokeDevice: "devices/revoke",
  hardware: "hardware/occupancy", state: "state", command: "commands", enter: "demo/enter", session: "session", health: "health", access: "access-log",
  lookup: "schools/lookup", switchRole: "demo/switch-role", verify: "auth/verify", forgot: "auth/forgot", reset: "auth/reset", resetPreview: "auth/reset-preview",
  account: "account", password: "account/password", twoStep: "account/two-step", sessions: "account/sessions", help: "members/help", roster: "roster", links: "members/links", editMember: "members/edit", reports: "reports", pageError: "page-error", start: "auth/start", googleBack: "auth/google/callback", cleverBack: "auth/clever/callback", linkIt: "auth/link", connections: "connections", unlink: "account/unlink", exportStudent: "students/export", eraseStudent: "students/erase",
};

const urlOf = (base, database, user, password) => {
  const u = new URL(base);
  u.pathname = `/${database}`;
  if (user) Object.assign(u, { username: user, password });
  return u.href;
};

async function asOwner(sql) {
  const c = new Client({ connectionString: OWNER });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

/** A new, empty database. `migrated: false` leaves out the tables. */
export async function newDatabase({ migrated = true } = {}) {
  const name = `realpass_test_${randomBytes(6).toString("hex")}`;
  await asOwner(`CREATE DATABASE ${name}`);
  const admin = urlOf(OWNER, name);
  const app = urlOf(OWNER, name, APP_USER, "app-password");
  if (migrated) await (await import("@/server/migrate")).migrate(admin, app);
  return { name, admin, app, drop: () => asOwner(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}

/**
 * Loads the real route handlers on a new database (or the one in `join`).
 * `sql` looks at the database as its owner, so tests can see everything and
 * set things up. It accepts "?" for parameters.
 */
export async function openApp(join) {
  const database = join ?? (await newDatabase());
  process.env.DATABASE_URL = database.app;
  process.env.REALPASS_DEMO_SCHOOLS ??= "on";
  const { getDb, closeDb } = await import("@/server/db");
  const routes = {};
  for (const [k, p] of Object.entries(ROUTES)) routes[k] = await import(new URL(`../../src/app/api/${p}/route.api.ts`, import.meta.url).href);
  const { connect } = await import("@/server/db");
  const owner = connect(database.admin, { max: 3 });
  const dollar = (s) => { let i = 0; return s.replace(/\?/g, () => `$${++i}`); };
  const sql = { one: (s, ...a) => owner.one(dollar(s), a), all: (s, ...a) => owner.all(dollar(s), a), run: (s, ...a) => owner.run(dollar(s), a) };
  return {
    getDb,
    routes,
    database,
    sql,
    cleanup: async () => {
      await closeDb();
      await owner.close();
      if (!join) await database.drop();
    },
  };
}

/** Calls a route handler the way a browser on this site would. */
export async function call(route, { method = "POST", body, cookie, headers = {}, url = "http://localhost:3000/api/x", stream } = {}) {
  const handler = route?.[method];
  if (!handler) return { status: 404, data: null, cookie: null, headers: new Headers() };
  const h = { host: new URL(url).host, ...headers };
  if (method !== "GET") Object.assign(h, { "content-type": "application/json", "x-realpass": "1", ...headers });
  if (cookie) h.cookie = cookie;
  const res = await handler(new Request(url, { method, headers: h, body: stream ?? (body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)), ...(stream ? { duplex: "half" } : {}) }));
  const text = await res.text();
  const set = res.headers.getSetCookie();
  return { status: res.status, data: text ? JSON.parse(text) : null, cookie: set.map((c) => c.split(";")[0]).join("; ") || null, setCookie: set, headers: res.headers };
}

/**
 * A fictional real school with an administrator, a teacher and a student, all
 * joined by invitation. New schools require two-step sign-in of administrators.
 * Most tests are about something else, so it is switched off here. What a new
 * school really starts with is tested in account.test.mjs.
 */
export async function newSchool(app, code) {
  const { createRealSchool } = await import("@/server/schools");
  const { routes, getDb, sql } = app;
  const at = code.toLowerCase();
  let ip = 1;
  const from = () => ({ "x-forwarded-for": `10.${code.charCodeAt(0)}.${code.charCodeAt(1)}.${ip++}` });
  const { schoolId, inviteToken } = await createRealSchool(getDb(), { name: `${code} High`, code, timezone: "UTC", adminEmail: `admin@${at}.test`, adminName: `Admin ${code}` });
  await sql.run("UPDATE school_settings SET settings_json = settings_json #- '{signIn}' WHERE school_id = ?", schoolId);
  await sql.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = ?", schoolId); // so that no server goes on with what it remembers
  const join = async (token, name) => {
    const r = await call(routes.accept, { body: { token, name, password: PASSWORD }, headers: from() });
    if (r.status !== 200) throw new Error(`join failed: ${r.status} ${JSON.stringify(r.data)}`);
    return r.cookie;
  };
  const admin = await join(inviteToken, `Admin ${code}`);
  const invite = async (body) => {
    const r = await call(routes.invite, { cookie: admin, body });
    if (r.status !== 201) throw new Error(`invite failed: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data.token;
  };
  const teacher = await join(await invite({ email: `teacher@${at}.test`, role: "teacher", name: `Teacher ${code}`, title: "Ms.", subject: "Math", room: "Room 101", floor: 1 }), `Teacher ${code}`);
  const teacherId = (await sql.one("SELECT id FROM teachers WHERE school_id = ?", schoolId)).id;
  const student = await join(await invite({ email: `student@${at}.test`, role: "student", name: `Student ${code}`, grade: 10, teacherId }), `Student ${code}`);
  return { code, schoolId, admin, teacher, student, teacherId, invite, join, email: (who) => `${who}@${at}.test`, studentId: (await sql.one("SELECT id FROM students WHERE school_id = ?", schoolId)).id };
}
