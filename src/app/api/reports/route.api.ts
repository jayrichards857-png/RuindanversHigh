import { getDb } from "@/server/db";
import { HttpError } from "@/server/errors";
import { handle, json, requireSession } from "@/server/http";
import { passReport, REPORT_DAYS_MAX } from "@/server/reports";

export const runtime = "nodejs";

/** A real school's own pass numbers per day. Administrators only. */
export const GET = handle(async (req) => {
  const session = await requireSession(req);
  const days = Number(new URL(req.url).searchParams.get("days") ?? 40);
  if (!Number.isInteger(days) || days < 1 || days > REPORT_DAYS_MAX) throw new HttpError(400, `days must be 1 to ${REPORT_DAYS_MAX}.`);
  return json(await passReport(getDb(), session, days));
});
