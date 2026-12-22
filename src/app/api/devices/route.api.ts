import { getDb } from "@/server/db";
import { createDevice, listDevices } from "@/server/devices";
import { checkSameSite, handle, json, readJson, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle(async (req) => json({ devices: await listDevices(getDb(), await requireSession(req)) }));

/** Registers a doorway sensor (its key is shown once) or a gateway (its sign-up code is shown once). */
export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  return json(await createDevice(getDb(), session, await readJson(req)), 201);
});
