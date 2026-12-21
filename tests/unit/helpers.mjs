// Shared by the security and concurrency tests: real route handlers, a real
// SQLite file, fictional schools. Nothing is mocked.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PASSWORD = "correct-horse-9";
const ROUTES = {
  login: "auth/login", logout: "auth/logout", accept: "invitations/accept", preview: "invitations/preview", invite: "invitations",
  revokeInvite: "invitations/revoke", members: "members", removeMember: "members/remove", devices: "devices", revokeDevice: "devices/revoke",
  hardware: "hardware/occupancy", state: "state", command: "commands", enter: "demo/enter", session: "session", health: "health", access: "access-log",
};

/** Points the app at a temporary database, then loads the real route handlers. */
export async function openApp(path) {
  const dir = path ? null : mkdtempSync(join(tmpdir(), "realpass-test-"));
  process.env.DATABASE_PATH = path ?? join(dir, "test.db");
  process.env.REALPASS_DEMO_SCHOOLS ??= "on";
  const { getDb } = await import("@/server/db");
  const routes = {};
  for (const [k, p] of Object.entries(ROUTES)) routes[k] = await import(new URL(`../../src/app/api/${p}/route.api.ts`, import.meta.url).href).catch(() => null);
  return { getDb, routes, path: process.env.DATABASE_PATH, cleanup: () => dir && rmSync(dir, { recursive: true, force: true }) };
}

/** Calls a route handler the way a browser on this site would. */
export async function call(route, { method = "POST", body, cookie, headers = {}, url = "http://localhost:3000/api/x", stream } = {}) {
  const handler = route?.[method];
  if (!handler) return { status: 404, data: null, cookie: null, headers: new Headers() };
  const h = { host: new URL(url).host, ...headers };
  if (method !== "GET") Object.assign(h, { "content-type": "application/json", "x-realpass": "1", ...headers });
  if (cookie) h.cookie = cookie;
  const res = await handler(new Request(url, { method, headers: h, body: stream ?? (body === undefined ? undefined : JSON.stringify(body)), ...(stream ? { duplex: "half" } : {}) }));
  const text = await res.text();
  const set = res.headers.getSetCookie();
  return { status: res.status, data: text ? JSON.parse(text) : null, cookie: set.map((c) => c.split(";")[0]).join("; ") || null, setCookie: set, headers: res.headers };
}

/** A fictional real school with an administrator, a teacher and a student, all joined by invitation. */
export async function newSchool(app, code) {
  const { createRealSchool } = await import("@/server/schools");
  const { routes, getDb } = app;
  const at = code.toLowerCase();
  let ip = 1;
  const from = () => ({ "x-forwarded-for": `10.${code.charCodeAt(0)}.${code.charCodeAt(1)}.${ip++}` });
  const { schoolId, inviteToken } = createRealSchool(getDb(), { name: `${code} High`, code, timezone: "UTC", adminEmail: `admin@${at}.test`, adminName: `Admin ${code}` });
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
  const one = (sql, ...a) => getDb().prepare(sql).get(...a);
  const teacherId = one("SELECT id FROM teachers WHERE school_id = ?", schoolId).id;
  const student = await join(await invite({ email: `student@${at}.test`, role: "student", name: `Student ${code}`, grade: 10, teacherId }), `Student ${code}`);
  return { code, schoolId, admin, teacher, student, teacherId, invite, email: (who) => `${who}@${at}.test`, studentId: one("SELECT id FROM students WHERE school_id = ?", schoolId).id };
}
