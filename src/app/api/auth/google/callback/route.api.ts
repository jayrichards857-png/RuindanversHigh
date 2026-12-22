import { getDb } from "@/server/db";
import { handle } from "@/server/http";
import { callback } from "@/server/provider-sign-in";

export const runtime = "nodejs";

/** Google sends the browser back here. This exact address is registered at Google (docs/google.md). */
export const GET = handle((req) => callback(req, getDb(), "google"));
