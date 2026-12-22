import { getDb } from "@/server/db";
import { testEvents } from "@/server/devices";
import { handle, json, requireSession } from "@/server/http";

export const runtime = "nodejs";

/** What one device sent in test mode. */
export const GET = handle(async (req) => json({ events: await testEvents(getDb(), await requireSession(req), new URL(req.url).searchParams) }));
