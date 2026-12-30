/**
 * Simulated "HallTempo AI" activity alerts.
 *
 * Nothing here is real machine learning and nothing connects to a sensor. It
 * produces believable demonstration alerts from two kinds of input, kept
 * strictly apart:
 *  - Anonymous hallway counts (simulated): can only say an AREA looks unusual.
 *    These alerts never name, count or locate a specific student.
 *  - Pass requests (records): can say demand is unusually high.
 * Alerts about individual students come only from pass records (see reducer).
 */
import type { Action } from "./reducer";
import { blockAt, minuteOfDay } from "./schedule";
import { HALLWAY_SENSORS, getDestination } from "./school";
import type { DemoState, OpsAlert } from "./types";

const MIN = 60_000;
export const AI_NAME = "HallTempo AI (simulated)";

const ANON_TYPES: OpsAlert["type"][] = ["hallway-activity", "movement-pattern"];
export const isAnonymousAlert = (a: OpsAlert) => ANON_TYPES.includes(a.type);

/** Minimum gap between anonymous hallway alerts, so the alert list never floods. */
const MIN_GAP = 3.5 * MIN;
/** Anonymous alerts that nobody resolves fade after this long. */
const AUTO_RESOLVE = 20 * MIN;

export function aiStep(s: DemoState, now: number, rnd: () => number): Action[] {
  const out: Action[] = [];
  const block = blockAt(now);

  // Untouched anonymous alerts resolve on their own once the counts settle.
  for (const a of s.alerts) {
    if (isAnonymousAlert(a) && a.status !== "resolved" && now - a.createdAt > AUTO_RESOLVE) {
      out.push({ type: "RESOLVE_ALERT", now, key: a.key, note: "Hallway counts returned to their usual level (simulated)" });
    }
  }

  if (block.kind !== "class") return out;
  const intoPeriod = minuteOfDay(now) - block.start;
  const leftInPeriod = block.end - minuteOfDay(now);

  /* ---- Unusual pass demand (from pass requests, school-wide) ---- */
  const demandKey = `pass-demand:${block.id}`;
  if (!s.alerts.some((a) => a.key === demandKey)) {
    const windowStart = now - 20 * MIN;
    const dayStart = s.dayStart;
    const bathroom = s.passes.filter((p) => getDestination(p.destinationId).kind === "bathroom" && p.requestedAt >= dayStart && p.requestedAt <= now);
    const recent = bathroom.filter((p) => p.requestedAt >= windowStart);
    const earlierMin = (windowStart - dayStart) / MIN;
    const baseline = earlierMin > 30 ? ((bathroom.length - recent.length) / earlierMin) * 20 : 0;
    if (baseline > 0 && recent.length >= 8 && recent.length >= 1.6 * baseline) {
      const byDest = new Map<string, number>();
      for (const p of recent) byDest.set(p.destinationId, (byDest.get(p.destinationId) ?? 0) + 1);
      const [topId, topN] = [...byDest.entries()].sort((a, b) => b[1] - a[1])[0];
      out.push({
        type: "UPSERT_ALERT",
        now,
        spec: {
          key: demandKey,
          type: "pass-demand",
          severity: "info",
          scope: "admin",
          source: "pass-requests",
          destinationId: topId,
          title: "Unusual pass activity",
          detail: `Bathroom requests are significantly higher than the usual rate for ${block.label}.`,
          why: `${recent.length} bathroom pass requests in the last 20 minutes, compared with about ${Math.max(1, Math.round(baseline))} in a typical 20 minutes today. The most requested is the ${getDestination(topId).name.toLowerCase()} (${topN}). Based on pass requests only.`,
        },
      });
    }
  }

  /* ---- Anonymous hallway activity (simulated sensors) ---- */
  if (intoPeriod < 6 || leftInPeriod < 4) return out;
  const anon = s.alerts.filter(isAnonymousAlert);
  const open = anon.filter((a) => a.status !== "resolved");
  const last = anon.reduce((m, a) => Math.max(m, a.createdAt), 0);
  if (open.length >= 2 || now - last < MIN_GAP || rnd() > 0.07) return out;

  const zones = HALLWAY_SENSORS.filter((z) => !open.some((a) => a.sensorId === z.id));
  if (!zones.length) return out;
  const zone = zones[Math.floor(rnd() * zones.length)];
  const seenToday = anon.some((a) => a.sensorId === zone.id);
  const pattern = seenToday ? rnd() < 0.7 : rnd() < 0.3;
  const ratio = (2.2 + rnd() * 1.6).toFixed(1);

  out.push({
    type: "UPSERT_ALERT",
    now,
    spec: pattern
      ? {
          key: `pattern:${zone.id}:${block.id}`,
          type: "movement-pattern",
          severity: "warning",
          scope: "admin",
          source: "anonymous-sensors",
          sensorId: zone.id,
          title: "Repeated unusual hallway traffic",
          detail: `Repeated unexplained hallway activity detected near the ${zone.area}.`,
          why: `Anonymous counts at the ${zone.name.toLowerCase()} (${zone.id}) have run above normal in the middle of ${block.label} on ${3 + Math.floor(rnd() * 2)} of the last 5 school days. This suggests the area could use a staff presence. It does not identify anyone or show that any particular student is involved.`,
        }
      : {
          key: `hallway:${zone.id}:${block.id}`,
          type: "hallway-activity",
          severity: "warning",
          scope: "admin",
          source: "anonymous-sensors",
          sensorId: zone.id,
          title: "Unusual hallway traffic",
          detail: `Observed traffic does not match expected pass activity near the ${zone.area} during ${block.label}.`,
          why: `Anonymous counts at the ${zone.name.toLowerCase()} (${zone.id}) are about ${ratio}× what is typical this far into the period. Sensors count people passing; they don't identify anyone or link to passes.`,
        },
  });
  return out;
}
