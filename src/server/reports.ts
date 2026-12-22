/**
 * What the Reports page shows for a real school: its own finished passes,
 * counted per day. (Demo schools use the made-up history in lib/analytics.ts.)
 *
 * Only totals and durations leave this file, never who had a pass.
 */
import type { ReportDay } from "@/lib/analytics";
import { thresholds } from "@/lib/policy";
import { minuteOfDay, scheduleForDate } from "@/lib/schedule";
import type { BellPeriod, DestinationKind } from "@/lib/types";
import { readAsAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import type { Db } from "./db";
import { loadWorld } from "./repo";
import { onSchoolClock } from "./schools";

const DAY = 86_400_000;
export const REPORT_DAYS_MAX = 120;

export interface PassReport {
  /** Class periods of the school's regular day: the columns of the charts. */
  blocks: BellPeriod[];
  /** Oldest first. Days without any pass (weekends, holidays) are left out. Today is not finished, so it isn't here. */
  days: ReportDay[];
}

/** The last `count` days on which passes were issued. */
export function passReport(db: Db, session: Session, count: number): Promise<PassReport> {
  return readAsAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const { world } = (await loadWorld(t, t.schoolId!))!;
    const { settings, clockOffset } = onSchoolClock(world, Date.now()).state;
    const today = Math.floor((Date.now() + clockOffset) / DAY) * DAY;
    const rows = await t.all<{ dest: string; kind: DestinationKind; started: number; ended: number | null; lim: number | null }>(
      `WITH p AS (
         SELECT destination_id, (data_json ->> 'startedAt')::float8 AS started, (data_json ->> 'endedAt')::float8 AS ended, (data_json ->> 'limitMin')::float8 AS lim
           FROM passes WHERE school_id = $1 AND data_json ->> 'startedAt' IS NOT NULL AND requested_at < $2
       ), days AS (SELECT DISTINCT floor(started / ${DAY}) AS d FROM p WHERE started < $2 ORDER BY d DESC LIMIT $3)
       SELECT p.destination_id AS dest, d.kind, p.started, p.ended, p.lim
         FROM p JOIN destinations d ON d.school_id = $1 AND d.id = p.destination_id
        WHERE p.started < $2 AND floor(p.started / ${DAY}) IN (SELECT d FROM days) ORDER BY p.started`,
      [t.schoolId, today, count],
    );
    const regular = settings.schedule.schedules.find((s) => s.id === "regular") ?? settings.schedule.schedules[0];
    const blocks = regular.periods;
    const days: ReportDay[] = [];
    let periods: BellPeriod[] = [];
    for (const r of rows) {
      const date = Math.floor(r.started / DAY) * DAY;
      let day = days.at(-1);
      if (day?.date !== date) {
        day = { date, passes: 0, passesByBlock: blocks.map(() => 0), passesByKind: { bathroom: 0, nurse: 0, office: 0, library: 0, counseling: 0 }, passesByDest: {}, durations: [], overdue: 0, unresolved: 0 };
        days.push(day);
        periods = scheduleForDate(settings.schedule, date).periods;
      }
      const m = minuteOfDay(r.started);
      const at = periods.find((x) => m >= x.start && m < x.end)?.id;
      const block = blocks.findIndex((b) => b.id === at); // -1 between periods, or in a period a regular day doesn't have
      day.passes++;
      day.passesByKind[r.kind]++;
      const byDest = (day.passesByDest[r.dest] ??= blocks.map(() => 0));
      if (block >= 0) {
        day.passesByBlock[block]++;
        byDest[block]++;
      }
      if (r.ended !== null) {
        const minutes = (r.ended - r.started) / 60_000;
        day.durations.push({ kind: r.kind, dest: r.dest, minutes: Math.round(minutes * 10) / 10 });
        const limit = r.lim ?? settings.policies[r.dest]?.timeLimitMin;
        if (limit !== undefined && minutes > limit) day.overdue++;
        if (limit !== undefined && minutes >= thresholds(limit, settings.escalation).unresolved) day.unresolved++;
      }
    }
    return { blocks, days };
  });
}
