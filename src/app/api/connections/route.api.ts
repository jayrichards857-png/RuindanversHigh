import { isObj } from "@/lib/commands";
import { connectionAction, listConnections, startConnect } from "@/server/connections";
import { getDb } from "@/server/db";
import { checkSameSite, handle, json, noteCookie, readJson, requireSession, visitor } from "@/server/http";
import { FLOW_COOKIE, FLOW_MINUTES } from "@/server/oidc";

export const runtime = "nodejs";

/** Whether Google and Clever are connected to this school, and how the last updates went. Administrators only. */
export const GET = handle(async (req) => json(await listConnections(getDb(), await requireSession(req))));

export const POST = handle(async (req) => {
  checkSameSite(req);
  const session = await requireSession(req);
  const body = await readJson(req, 256 * 1024);
  if (isObj(body) && body.action === "connect") {
    const { url, cookie } = await startConnect(getDb(), session, body, visitor(req));
    return json({ url }, 200, {}, [noteCookie(req, FLOW_COOKIE, cookie, FLOW_MINUTES)]);
  }
  return json(await connectionAction(getDb(), session, body, visitor(req)));
});
