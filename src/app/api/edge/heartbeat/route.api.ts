import { getDb } from "@/server/db";
import { heartbeat } from "@/server/edge";
import { bearer, handle, json, readJson } from "@/server/http";

export const runtime = "nodejs";

/** "I'm still here", every minute, with numbers about the device itself. */
export const POST = handle(async (req) => json(await heartbeat(getDb(), bearer(req), await readJson(req, 256 * 1024))));
