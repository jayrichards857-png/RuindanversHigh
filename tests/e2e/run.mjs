// Runs the browser tests, each on its own new database and server.
//
//   npm run build && npm run test:e2e                  everything on the real server
//   npm run test:e2e -- monitor accounts               only these
//   npm run build:static && npm run test:e2e -- --static   the offline preview in out/
//
// "gateway" starts the real gateway software (edge/) and needs FFmpeg and a
// Python it is installed in: REALPASS_EDGE_PYTHON=/path/to/python
//
// Needs PostgreSQL (TEST_DATABASE_URL, default the one from compose.yaml) and
// Playwright with Chromium: npm i -g playwright && playwright install chromium
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { Client } from "pg";
import { CLIENT as CLEVER } from "../fake-clever.mjs";
import { CLIENT } from "../fake-google.mjs";

const args = process.argv.slice(2);
const isStatic = args.includes("--static");
const ALL = isStatic ? ["site", "demo", "mobile"] : ["security", "schools", "cameras", "secure", ...(process.env.REALPASS_EDGE_PYTHON ? ["gateway"] : []), "accounts", "setup", "google", "clever", "demo", "monitor", "site", "mobile"];
const suites = args.filter((a) => !a.startsWith("--"));
const AT_ONCE = Number(process.env.E2E_AT_ONCE) || 3;
/** Where the build is, when it isn't here. */
const APP = process.env.E2E_APP ?? process.cwd();
const OWNER = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres-dev@localhost:5432/postgres";
const NODE_PATH = [process.env.NODE_PATH, execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim()].filter(Boolean).join(":");

const wrong = (suites.length ? suites : ALL).filter((s) => !ALL.includes(s));
if (wrong.length) throw new Error(`No such tests: ${wrong.join(", ")}. There are: ${ALL.join(", ")}`);

const asOwner = async (sql) => {
  const c = new Client({ connectionString: OWNER });
  await c.connect();
  await c.query(sql).finally(() => c.end());
};
const url = (database, user, password) => Object.assign(new URL(OWNER), { pathname: `/${database}`, ...(user ? { username: user, password } : {}) }).href;

/** Runs a program to its end and keeps what it printed. */
const run = (cmd, argv, env, seconds = 240) =>
  new Promise((ok) => {
    const p = spawn(cmd, argv, { env: { ...process.env, NODE_PATH, ...env }, timeout: seconds * 1000 });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.stderr.on("data", (d) => (text += d));
    p.on("close", (code) => ok({ code, text }));
  });

async function start(port, env) {
  const p = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], { cwd: APP, env: { ...process.env, REALPASS_DEMO_SCHOOLS: "on", ...env } });
  let text = "";
  p.stdout.on("data", (d) => (text += d));
  p.stderr.on("data", (d) => (text += d));
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false)) return p;
    await new Promise((r) => setTimeout(r, 200));
  }
  p.kill();
  throw new Error(`The server did not start. Is there a build (npm run build)?\n${text.slice(-1500)}`);
}

async function runSuite(name, i) {
  const port = 3600 + i * 10;
  const base = `http://localhost:${port}`;
  const database = `realpass_e2e_${name}_${randomBytes(4).toString("hex")}`;
  await asOwner(`CREATE DATABASE ${database}`);
  const servers = [];
  try {
    const db = { DATABASE_URL: url(database, "realpass_e2e", "app-password") };
    const migrated = await run("npm", ["run", "-s", "db:migrate"], { ...db, DATABASE_ADMIN_URL: url(database) });
    if (migrated.code) throw new Error(migrated.text);
    const env = { ...db, REALPASS_PUBLIC_URL: base };
    if (name === "accounts") Object.assign(env, { REALPASS_SECRET_KEY: randomBytes(32).toString("base64"), SMTP_URL: `smtp://127.0.0.1:${port + 5}`, MAIL_FROM: "RealPass <no-reply@realpass.test>", TEST_SMTP_PORT: String(port + 5) });
    if (name === "google") Object.assign(env, { REALPASS_DEMO_SCHOOLS: "off", REALPASS_SECRET_KEY: randomBytes(32).toString("base64"), REALPASS_TEST_GOOGLE: `http://127.0.0.1:${port + 6}`, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret });
    if (name === "clever") Object.assign(env, { REALPASS_DEMO_SCHOOLS: "off", REALPASS_SECRET_KEY: randomBytes(32).toString("base64"), REALPASS_TEST_CLEVER: `http://127.0.0.1:${port + 7}`, CLEVER_CLIENT_ID: CLEVER.id, CLEVER_CLIENT_SECRET: CLEVER.secret });
    const urls = name === "security" ? [port, port + 1] : [port];
    for (const p of urls) servers.push(await start(p, env));
    return await run(process.execPath, [`tests/e2e/${name}.cjs`, ...urls.map((p) => `http://localhost:${p}`)], env);
  } finally {
    await Promise.all(servers.map((p) => new Promise((ok) => (p.on("close", ok), p.kill()))));
    await asOwner(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  }
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
let files;
if (isStatic) {
  const out = join(APP, "out");
  if (!existsSync(out)) throw new Error("There is no out/ folder. Run: npm run build:static");
  files = createServer((req, res) => {
    const path = join(out, normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)));
    const file = path.endsWith("/") ? join(path, "index.html") : path;
    if (!file.startsWith(out) || !existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  }).listen(3590);
}

const todo = (suites.length ? suites : ALL).map((name, i) => ({ name, i }));
let failed = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let t; (t = todo.shift()); ) {
      const r = await (isStatic ? run(process.execPath, [`tests/e2e/${t.name}.cjs`, "http://localhost:3590", "--static"], {}) : runSuite(t.name, t.i)).catch((e) => ({ code: 1, text: String(e.message) }));
      const line = r.text.split("\n").findLast((l) => /\d+\/\d+ passed/.test(l)) ?? `${t.name}: did not finish`;
      if (r.code) failed++;
      const problems = r.text.split("\n").filter((l) => /^FAIL|CRASH|Error/.test(l));
      console.log(`${r.code ? "✗" : "✓"} ${line}${r.code ? `\n${(problems.length ? problems : r.text.split("\n").slice(-15)).join("\n").slice(0, 3000)}` : ""}`);
    }
  }),
);
files?.close();
process.exitCode = failed ? 1 : 0;
