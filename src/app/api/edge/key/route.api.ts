import { getDb } from "@/server/db";
import { rotateKey } from "@/server/devices";
import { bearer, handle, json } from "@/server/http";

export const runtime = "nodejs";

/** A gateway changes its own key. */
export const POST = handle(async (req) => json(await rotateKey(getDb(), bearer(req)), 201));
