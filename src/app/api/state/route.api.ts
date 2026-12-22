import { createHash } from "node:crypto";
import { getDb } from "@/server/db";
import { handle, json, jsonText, requireSession } from "@/server/http";
import { viewSchool } from "@/server/schools";

export const runtime = "nodejs";

/**
 * The signed-in person's view of their own school, brought up to date.
 *
 * A screen says which version it already shows (x-realpass-have). If that is
 * still right, only the time goes back, which saves most of the traffic. The
 * version is a fingerprint of everything in the view except the time, so two
 * people only share one if they may see exactly the same.
 */
export const GET = handle(async (req) => {
  const session = await requireSession(req);
  const { serverNow, ...view } = await viewSchool(getDb(), session);
  const text = JSON.stringify(view);
  const version = createHash("sha256").update(text).digest("base64url").slice(0, 22);
  if (req.headers.get("x-realpass-have") === version) return json({ unchanged: true, serverNow });
  return jsonText(`{"version":"${version}","snapshot":{"serverNow":${serverNow},${text.slice(1)}}`);
});
