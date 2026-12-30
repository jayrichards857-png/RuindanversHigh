import { isObj } from "@/lib/commands";
import { getDb } from "@/server/db";
import { checkSameSite, clientAddress, handle, json, readJson } from "@/server/http";
import { takeByAddress } from "@/server/limits";
import { log } from "@/server/log";

export const runtime = "nodejs";

/** The kind of error and where in HallTempo it happened. Emails and numbers are blanked: they could be somebody's. */
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max).replace(/\S+@\S+/g, "[email]").replace(/\d{4,}/g, "[number]").replace(/[\r\n]+/g, " ") : undefined);

/** A page crashed in somebody's browser. Without this, only the person looking at it would know. */
export const POST = handle(async (req) => {
  checkSameSite(req);
  await takeByAddress(getDb(), "page-error", clientAddress(req), "Too many reports.");
  const body = await readJson(req);
  if (isObj(body)) log.error("a page crashed in a browser", new Error(clean(body.message, 200) ?? "no message"), { page: clean(body.page, 60), digest: clean(body.digest, 40) });
  return json({ ok: true });
});
