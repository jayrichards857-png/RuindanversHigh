/**
 * RealPass server administration.
 *
 *   npm run db:migrate                      apply database migrations
 *   npm run db:seed                         create the three demo schools (idempotent)
 *   npm run db:reset-demo -- RPS-DEMO-1042  wipe and reseed one demo school
 *   npm run school:create -- --name "Lincoln High School" --code LHS-2027 \
 *        --timezone America/Chicago --admin-email principal@example.org
 *
 * Uses DATABASE_PATH (default ./data/realpass.db).
 */
import { databasePath, getDb, migrate } from "@/server/db";
import { findSchoolByCode } from "@/server/repo";
import { createRealSchool, resetDemoSchool, seedDemoSchools } from "@/server/schools";

const [command, ...rest] = process.argv.slice(2);

function flag(name: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

function main() {
  const db = getDb();
  switch (command) {
    case "migrate": {
      const applied = migrate(db);
      console.log(`Database: ${databasePath()}`);
      console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date.");
      return;
    }
    case "seed": {
      const created = seedDemoSchools(db);
      console.log(created.length ? `Created demo schools: ${created.join(", ")}` : "Demo schools already exist.");
      return;
    }
    case "reset-demo": {
      const code = (rest[0] ?? "").toUpperCase();
      const school = findSchoolByCode(db, code);
      if (!school || !school.is_demo) throw new Error(`Not a demo school: ${code}`);
      resetDemoSchool(db, school.id);
      console.log(`Reset ${code}.`);
      return;
    }
    case "create-school": {
      const name = flag("name");
      const code = flag("code");
      const timezone = flag("timezone") ?? "America/Chicago";
      const adminEmail = flag("admin-email");
      if (!name || !code || !adminEmail) throw new Error('Usage: npm run school:create -- --name "School name" --code CODE --admin-email you@school.org [--timezone America/Chicago]');
      const { inviteToken } = createRealSchool(db, { name, code, timezone, adminEmail, adminName: flag("admin-name") });
      const base = process.env.REALPASS_PUBLIC_URL?.replace(/\/$/, "") ?? "http://localhost:3000";
      console.log(`Created ${name} (${code.toUpperCase()}).`);
      console.log("Send this one-time link to the first administrator (valid 7 days). It sets their password:");
      console.log(`${base}/app/invite#token=${inviteToken}`);
      return;
    }
    default:
      console.log("Commands: migrate | seed | reset-demo CODE | create-school --name --code --admin-email [--timezone]");
      process.exitCode = command ? 1 : 0;
  }
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
