import type { AlertSeverity } from "./types";
import { AREAS, DESTINATIONS } from "./school";

/** What a hall monitor can tell the office. A person saw it: RealPass never writes one of these by itself. */
export const REPORT_KINDS = {
  help: { label: "Someone needs help", severity: "critical" },
  safety: { label: "Something is broken or unsafe", severity: "warning" },
  crowd: { label: "A group is gathering", severity: "warning" },
  pass: { label: "A question about a pass", severity: "info" },
  other: { label: "Something else", severity: "info" },
} as const satisfies Record<string, { label: string; severity: AlertSeverity }>;

export type ReportKind = keyof typeof REPORT_KINDS;
export const REPORT_KIND_IDS = Object.keys(REPORT_KINDS) as ReportKind[];

/** Places a report can be about: the school's shared areas, then its destinations. */
export function reportPlaces(): { id: string; name: string }[] {
  return [...AREAS.map((a) => ({ id: a.id, name: a.name })), ...DESTINATIONS.map((d) => ({ id: d.id, name: d.name })), { id: "outside", name: "Outside or another place" }];
}
export const reportPlaceName = (id: string) => reportPlaces().find((p) => p.id === id)?.name;
