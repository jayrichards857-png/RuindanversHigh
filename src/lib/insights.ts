import { FACILITIES, FACILITY_IDS, getFacility } from "./school";
import type { CongestionLevel, FacilityId } from "./types";

export interface FacilitySnapshot {
  id: FacilityId;
  occupancy: number;
  capacity: number;
  utilization: number;
  level: CongestionLevel;
  entriesLast30: number;
  expectedLast30: number;
  volumeRatio: number;
}

export interface Insight {
  id: string;
  facilityId?: FacilityId;
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  recommendation?: string;
}

export const VOLUME_ALERT_RATIO = 1.2;

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Pattern-based insights from aggregate, anonymous counts only. In this demo
 * the counts are simulated; nothing is derived from images or identities.
 */
export function buildInsights(f: Record<FacilityId, FacilitySnapshot>): Insight[] {
  const out: Insight[] = [];
  const quietest = [...FACILITY_IDS].sort((a, b) => f[a].utilization - f[b].utilization)[0];

  for (const meta of FACILITIES) {
    const s = f[meta.id];
    const elevated = s.volumeRatio >= VOLUME_ALERT_RATIO;
    const alternative =
      quietest !== meta.id && f[quietest].level === "normal"
        ? `Consider pointing new bathroom requests to the ${lower(getFacility(quietest).name)}, currently at ${Math.round(f[quietest].utilization)}% of estimated capacity.`
        : undefined;

    if (elevated) {
      const pctOver = Math.round((s.volumeRatio - 1) * 100);
      out.push({
        id: `volume-${meta.id}`,
        facilityId: meta.id,
        severity: s.level === "congested" ? "critical" : "warning",
        title: `${meta.name} activity is above its normal level for this period.`,
        detail: `${s.entriesLast30} anonymous entries in the last 30 minutes vs. about ${Math.round(s.expectedLast30)} typical for this time of day (+${pctOver}%).`,
        recommendation: alternative,
      });
    } else if (s.level === "congested") {
      out.push({
        id: `congested-${meta.id}`,
        facilityId: meta.id,
        severity: "critical",
        title: `${meta.name} is congested.`,
        detail: `Estimated occupancy is ${s.occupancy} of ${s.capacity} (${Math.round(s.utilization)}%), although overall activity volume is within its normal range.`,
        recommendation: alternative,
      });
    } else if (s.volumeRatio <= 0.6 && s.expectedLast30 >= 8) {
      out.push({
        id: `quiet-${meta.id}`,
        facilityId: meta.id,
        severity: "info",
        title: `${meta.name} is quieter than usual for this period.`,
        detail: `${s.entriesLast30} entries in the last 30 minutes vs. about ${Math.round(s.expectedLast30)} typical.`,
      });
    }
  }

  if (!out.some((i) => i.severity !== "info")) {
    out.unshift({
      id: "all-normal",
      severity: "info",
      title: "All monitored facilities are within their normal ranges for this period.",
      detail: `Lowest utilization right now: ${lower(getFacility(quietest).name)} at ${Math.round(f[quietest].utilization)}%.`,
    });
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
