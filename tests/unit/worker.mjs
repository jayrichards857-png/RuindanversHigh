// One extra server process for concurrency.test.mjs. Runs a job against the
// shared database, starting at the same moment as the other workers.
import { openApp, call } from "./helpers.mjs";

const job = JSON.parse(process.argv[2]);
const wait = () => new Promise((ok) => setTimeout(ok, Math.max(0, job.startAt - Date.now())));
const out = (x) => process.stdout.write(`RESULT ${JSON.stringify(x)}\n`);
const app = await openApp(job.database);

if (job.kind === "first-start") {
  const { migrate } = await import("@/server/migrate");
  const { seedDemoSchools } = await import("@/server/schools");
  await wait();
  try {
    await migrate(job.database.admin, job.database.app);
    await seedDemoSchools(app.getDb());
    out(["ok"]);
  } catch (e) {
    out([e.message]);
  }
} else {
  await app.getDb().one("SELECT 1"); // connected and ready
  await wait();
  const statuses = [];
  for (let i = 0; i < job.count; i++) {
    const res = await call(app.routes[job.route], { cookie: job.cookie, body: JSON.parse(JSON.stringify(job.body).replaceAll("#", `${job.worker}-${i}`)), headers: job.headers });
    statuses.push(res.status);
  }
  out(statuses);
}
await app.cleanup();
