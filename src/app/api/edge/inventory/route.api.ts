import { saveInventory } from "@/server/cameras";
import { getDb } from "@/server/db";
import { bearer, handle, json, readJson } from "@/server/http";

export const runtime = "nodejs";

/** The gateway's list of cameras. No addresses, no passwords, and nothing is switched on by being listed. */
export const POST = handle(async (req) => json(await saveInventory(getDb(), bearer(req), await readJson(req, 512 * 1024))));
