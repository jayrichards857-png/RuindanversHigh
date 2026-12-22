import { createDevice, listDevices } from "@/server/accounts";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle(async (req) => json({ devices: await listDevices(getDb(), await requireSession(req)) }));

/** Registers an approved doorway counter. The device token is shown once. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await createDevice(getDb(), session, await readJson(req)), 201);
});
