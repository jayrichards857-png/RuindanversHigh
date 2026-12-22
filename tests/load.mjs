// How many open screens can one server take? Makes a fictional school with
// many signed-in people and lets every screen refresh like the real app does
// (every 2.5 seconds, or 10 for a student without a pass), while students
// request passes and teachers approve them.
//
//   DATABASE_ADMIN_URL=… node tests/load.mjs http://localhost:3000 [people] [seconds]
//
// Use a test database only: this writes accounts straight into it.
import { createHash, randomBytes } from "node:crypto";
import { Agent, request } from "node:http";
import { Client } from "pg";

const [BASE = "http://localhost:3000", PEOPLE = "600", SECONDS = "30"] = process.argv.slice(2);
const people = Number(PEOPLE);
const POLL = 2500;
const c = new Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await c.connect();

// Copy a school made the normal way (npm run school:create) and fill it.
const code = process.env.LOAD_SCHOOL;
const school = (await c.query("SELECT id FROM schools WHERE code = $1", [code])).rows[0]?.id;
if (!school) throw new Error("Set LOAD_SCHOOL to the code of an empty school made with npm run school:create");
const now = Date.now();
const teachers = Math.max(1, Math.round(people / 21));
const users = Array.from({ length: people }, (_, i) => {
  const role = i === 0 ? "admin" : i <= teachers ? "teacher" : "student";
  const token = randomBytes(32).toString("base64url");
  return { i, role, token, hash: createHash("sha256").update(token).digest("hex"), teacher: role === "teacher" ? `t_${code}_${i}` : null, student: role === "student" ? `s_${code}_${i}` : null, of: `t_${code}_${1 + (i % teachers)}` };
});
const j = JSON.stringify(users);
const rows = "FROM json_to_recordset($2) AS x(i int, role text, hash text, teacher text, student text, of text)";
await c.query("BEGIN");
await c.query(`INSERT INTO teachers (school_id, id, name, display_name, subject, room, floor) SELECT $1, x.teacher, 'Teacher ' || i, 'Mx. T' || i, 'Math', 'Room ' || i, 1 ${rows} WHERE role = 'teacher'`, [school, j]);
await c.query(`INSERT INTO students (school_id, id, first_name, last_name, grade, teacher_id) SELECT $1, x.student, 'Student', 'N' || i, 10, x.of ${rows} WHERE role = 'student'`, [school, j]);
await c.query(`INSERT INTO users (id, school_id, email, name, is_demo, created_at, totp_since) SELECT 'u_' || $1 || i, $1, 'load' || i || '@load.example', 'Person ' || i, false, $3::bigint, CASE WHEN role = 'admin' THEN $3::bigint END ${rows}`, [school, j, now]);
await c.query(`INSERT INTO memberships (id, school_id, user_id, role, student_id, teacher_id, status, created_at) SELECT 'm_' || $1 || i, $1, 'u_' || $1 || i, role, student, teacher, 'active', $3 ${rows}`, [school, j, now]);
await c.query(`INSERT INTO sessions (token_hash, school_id, user_id, membership_id, created_at, expires_at, last_seen_at, id, via) SELECT hash, $1, 'u_' || $1 || i, 'm_' || $1 || i, $3::bigint, $3::bigint + 36000000, $3::bigint, 'load' || $1 || i, 'password' ${rows}`, [school, j, now]);
await c.query("UPDATE schools SET roster_rev = roster_rev + 1 WHERE id = $1", [school]);
await c.query("COMMIT");
await c.end();

const agent = new Agent({ keepAlive: true, maxSockets: 400 });
const took = { refresh: [], change: [] };
let bytes = 0;
const bad = {};
function send(kind, u, path, body, headers = {}) {
  const from = performance.now();
  return new Promise((ok) => {
    const req = request(BASE + path, { agent, method: body ? "POST" : "GET", headers: { cookie: `rp_session=${u.token}`, ...(body ? { "content-type": "application/json", "x-realpass": "1" } : {}), ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        took[kind].push(performance.now() - from);
        bytes += text.length;
        if (res.statusCode !== 200 && res.statusCode !== 409) bad[res.statusCode] = (bad[res.statusCode] ?? 0) + 1;
        ok(text ? JSON.parse(text) : null);
      });
    });
    req.on("error", (e) => ((bad[e.code] = (bad[e.code] ?? 0) + 1), ok(null)));
    req.end(body && JSON.stringify(body));
  });
}

const end = Date.now() + Number(SECONDS) * 1000;
async function screen(u) {
  await new Promise((r) => setTimeout(r, Math.random() * (u.role === "student" ? 4 : 1) * POLL));
  let next = Date.now();
  while (Date.now() < end) {
    const r = await send("refresh", u, "/api/state", undefined, u.have ? { "x-realpass-have": u.have } : {});
    if (r?.version) u.have = r.version;
    if (r?.snapshot) u.out = r.snapshot.state.passes.some((p) => p.studentId === u.student && (p.status === "active" || p.status === "pending"));
    if (r?.snapshot && u.role === "teacher") {
      const wait = r.snapshot.state.passes.find((p) => p.status === "pending" && p.teacherId === u.teacher);
      if (wait) await send("change", u, "/api/commands", { type: "approve", passId: wait.id, override: true, reason: "ok" });
    }
    // Far more than a real day: about one request per student every 25 minutes.
    if (u.role === "student" && !u.out && Math.random() < 1 / 150) await send("change", u, "/api/commands", { type: "request-pass", destinationId: "nurse", reason: "Not feeling well", urgent: true });
    next += u.role === "student" && !u.out ? 4 * POLL : POLL;
    await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
  }
}
const from = Date.now();
await Promise.all(users.map(screen));
const s = (Date.now() - from) / 1000;
const line = (name, a) => {
  a.sort((x, y) => x - y);
  const at = (q) => Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0);
  console.log(`${name}: ${a.length} (${(a.length / s).toFixed(0)}/s)  half under ${at(0.5)} ms, 95% under ${at(0.95)} ms, slowest ${at(1)} ms`);
};
console.log(`${people} people for ${s.toFixed(0)} s: ${teachers} teachers, ${people - teachers - 1} students`);
line("Refreshes", took.refresh);
line("Changes  ", took.change);
console.log(`Sent ${(bytes / 1e6 / s).toFixed(2)} MB/s. Errors: ${Object.keys(bad).length ? JSON.stringify(bad) : "none"}`);
process.exit(Object.keys(bad).length ? 1 : 0);
