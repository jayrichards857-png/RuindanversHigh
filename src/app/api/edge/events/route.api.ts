import { getDb } from "@/server/db";
import { ingestEvents } from "@/server/edge";
import { bearer, handle, json, readJson } from "@/server/http";

export const runtime = "nodejs";

/** Anonymous counts and status from doorway sensors and gateways, version 1.0 (docs/api.md, edge/contract). */
export const POST = handle(async (req) => json(await ingestEvents(getDb(), bearer(req), await readJson(req, 256 * 1024))));
