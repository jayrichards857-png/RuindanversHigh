import { DEMO_SCHOOLS } from "@/lib/demo-schools";
import { getDb } from "@/server/db";
import { demoEnabled, handle, json } from "@/server/http";
import { seedDemoSchools } from "@/server/schools";

export const runtime = "nodejs";

export const GET = handle(() => {
  if (!demoEnabled()) return json({ schools: [] });
  seedDemoSchools(getDb());
  return json({ schools: DEMO_SCHOOLS });
});
