import { getDb } from "@/server/db";
import { handle } from "@/server/http";
import { callback } from "@/server/provider-sign-in";

export const runtime = "nodejs";

/** Clever sends the browser back here, also for people who start on Clever's own page. Registered at Clever (docs/clever.md). */
export const GET = handle((req) => callback(req, getDb(), "clever"));
