import { signInWays } from "@/server/connections";
import { getDb } from "@/server/db";
import { demoEnabled, handle, json } from "@/server/http";
import { mailReady } from "@/server/mail";
import { findSchoolByCode } from "@/server/repo";
import { seedDemoSchools } from "@/server/schools";

export const runtime = "nodejs";

/**
 * Identifies a school from its code. It only says which school the code
 * belongs to and how to get in; it never grants access or returns records.
 */
export const GET = handle(async (req) => {
  const code = (new URL(req.url).searchParams.get("code") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,40}$/.test(code)) return json({ error: "Enter a school code like RPS-DEMO-1042." }, 400);
  const db = getDb();
  if (demoEnabled()) await seedDemoSchools(db);
  const school = await findSchoolByCode(db, code);
  if (!school || (school.is_demo && !demoEnabled())) return json({ error: "No school uses that code. Check it with your school office." }, 404);
  return json({ code: school.code, name: school.name, demo: Boolean(school.is_demo), emailReset: mailReady(), signInWith: school.is_demo ? [] : await signInWays(db, school.id) });
});
