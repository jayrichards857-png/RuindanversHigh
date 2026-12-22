/**
 * RealPass server administration.
 *
 *   npm run db:migrate                      create or update the database (owner)
 *   npm run db:seed                         create the three demo schools (idempotent)
 *   npm run db:reset-demo -- RPS-DEMO-1042  wipe and reseed one demo school
 *   npm run db:import-sqlite -- FILE        one-time copy from the old SQLite database (owner)
 *   npm run school:create -- --name "Lincoln High School" --code LHS-2027 \
 *        --timezone America/Chicago --admin-email principal@example.org
 *
 * DATABASE_URL is the app's limited user. DATABASE_ADMIN_URL is the owner.
 */
import { existsSync } from "node:fs";
import { closeDb, getDb } from "@/server/db";
import { migrate } from "@/server/migrate";
import { findSchoolByCode } from "@/server/repo";
import { createRealSchool, resetDemoSchool, seedDemoSchools } from "@/server/schools";
import { importSqlite } from "./import-sqlite";

// The same settings file the app reads in development. Real environment variables win.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const [command, ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function owner(): string {
  const url = process.env.DATABASE_ADMIN_URL?.trim();
  if (!url) throw new Error("DATABASE_ADMIN_URL is not set. This command needs the database owner. See \"Set up the database\" in README.md.");
  return url;
}

async function main() {
  switch (command) {
    case "migrate": {
      const applied = await migrate(owner(), process.env.DATABASE_URL?.trim());
      console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date.");
      return;
    }
    case "seed": {
      const created = await seedDemoSchools(getDb());
      console.log(created.length ? `Created demo schools: ${created.join(", ")}` : "Demo schools already exist.");
      return;
    }
    case "reset-demo": {
      const code = (rest[0] ?? "").toUpperCase();
      const school = await findSchoolByCode(getDb(), code);
      if (!school || !school.is_demo) throw new Error(`Not a demo school: ${code}`);
      await resetDemoSchool(getDb(), school.id);
      console.log(`Reset ${code}.`);
      return;
    }
    case "import-sqlite": {
      if (!rest[0]) throw new Error("Usage: npm run db:import-sqlite -- ./data/realpass.db");
      const { DatabaseSync } = await import("node:sqlite");
      const counts = await importSqlite(new DatabaseSync(rest[0], { readOnly: true }), owner());
      for (const [table, n] of Object.entries(counts)) console.log(`${table.padEnd(20)} ${n}`);
      console.log("Done. Keep the old file until you have checked the schools.");
      return;
    }
    case "create-school": {
      const name = flag("name");
      const code = flag("code");
      const timezone = flag("timezone") ?? "America/Chicago";
      const adminEmail = flag("admin-email");
      if (!name || !code || !adminEmail) throw new Error('Usage: npm run school:create -- --name "School name" --code CODE --admin-email you@school.org [--timezone America/Chicago]');
      const { inviteToken } = await createRealSchool(getDb(), { name, code, timezone, adminEmail, adminName: flag("admin-name") });
      const base = process.env.REALPASS_PUBLIC_URL?.replace(/\/$/, "") ?? "http://localhost:3000";
      console.log(`Created ${name} (${code.toUpperCase()}).`);
      console.log("Send this one-time link to the first administrator (valid 7 days). It sets their password:");
      console.log(`${base}/app/invite#token=${inviteToken}`);
      return;
    }
    default:
      console.log("Commands: migrate | seed | reset-demo CODE | import-sqlite FILE | create-school --name --code --admin-email [--timezone]");
      process.exitCode = command ? 1 : 0;
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(closeDb);
