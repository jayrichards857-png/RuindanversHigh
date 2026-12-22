import { gatewayConfig } from "@/server/cameras";
import { getDb } from "@/server/db";
import { bearer, handle, json } from "@/server/http";

export const runtime = "nodejs";

/** What an administrator switched on for this gateway. */
export const GET = handle(async (req) => json(await gatewayConfig(getDb(), bearer(req))));
