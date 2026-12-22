/**
 * Runs once when a server starts. Named .api.ts so the static export, which
 * has no server, leaves it out.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ getDb, databaseProblems }, { scheduleMaintenance }, { log }] = await Promise.all([import("@/server/db"), import("@/server/maintenance"), import("@/server/log")]);
  scheduleMaintenance(getDb);
  // Say what is wrong right away, not when the first person tries to sign in.
  void Promise.resolve()
    .then(() => databaseProblems(getDb()))
    .then((problems) => problems.forEach((p) => log.error("not ready", new Error(p))))
    .catch((e) => log.error("not ready", e));
}
