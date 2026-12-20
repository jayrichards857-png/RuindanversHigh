import { listMembers } from "@/server/accounts";
import { getDb } from "@/server/db";
import { handle, json, requireSession } from "@/server/http";

export const runtime = "nodejs";

export const GET = handle((req) => json({ members: listMembers(getDb(), requireSession(req)) }));
