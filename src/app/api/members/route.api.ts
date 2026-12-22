import { listMembers } from "@/server/accounts";
import { getDb } from "@/server/db";
import { handle, json, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle(async (req) => json({ members: await listMembers(getDb(), await requireSession(req)) }));
