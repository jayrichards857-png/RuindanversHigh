import { getDb } from "@/server/db";
import { enrollDevice } from "@/server/devices";
import { clientAddress, handle, json, readJson } from "@/server/http";

export const runtime = "nodejs";

/** A new gateway swaps its one-time sign-up code for its own key. */
export const POST = handle(async (req) => json(await enrollDevice(getDb(), await readJson(req), clientAddress(req)), 201));
