"use client";

import { Ban, CircleSlash } from "lucide-react";
import { activeAt, policyFor } from "@/lib/passes";
import { getDestination } from "@/lib/school";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities } from "@/state/demo";
import { LEVEL_META, cx } from "./ui";

/**
 * One-line availability for a destination: closures first, then facility status
 * for bathrooms (anonymous estimate) or pass load for other destinations.
 */
export function DestinationAvailability({ id, showLimit, limitMin }: { id: string; showLimit?: boolean; limitMin?: number }) {
  const { state } = useDemo();
  const facilities = useFacilities();
  const caps = useCapabilities();
  const d = getDestination(id);
  const policy = policyFor(state.settings, id);
  const limit = showLimit ? ` · ${limitMin ?? policy.timeLimitMin} min limit` : "";
  if (!policy.enabled) {
    return (
      <span className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
        <CircleSlash className="size-3.5" aria-hidden /> Not offered right now
      </span>
    );
  }
  if (policy.status !== "available") {
    return (
      <span className="flex flex-wrap items-center gap-x-1.5 text-xs font-semibold text-crit-ink">
        <Ban className="size-3.5" aria-hidden /> {policy.status === "closed" ? "Closed" : "Temporarily unavailable"}
        {policy.statusReason && <span className="font-normal text-ink-3">· {policy.statusReason}</span>}
      </span>
    );
  }
  const out = activeAt(state, id);
  const full = out >= policy.maxConcurrent;
  if (d.facilityId && caps.seeOccupancy) {
    const f = facilities[d.facilityId];
    const m = LEVEL_META[f.level];
    const showPct = state.role !== "student" || state.settings.privacy.studentOccupancyDetail === "percent";
    return (
      <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
        <m.icon className={cx("size-3.5", f.level === "normal" ? "text-good-ink" : f.level === "busy" ? "text-warn-ink" : "text-crit-ink")} aria-hidden />
        <span className="font-semibold">{full ? "At pass limit" : m.label}</span>
        <span className="text-ink-3">
          {showPct ? `· ${Math.round(f.utilization)}% full` : ""}
          {limit}
        </span>
      </span>
    );
  }
  return (
    <span className={cx("text-xs", full ? "font-semibold text-crit-ink" : "text-ink-3")}>
      {full ? "At pass limit" : `${out} of ${policy.maxConcurrent} passes in use`}
      {limit}
    </span>
  );
}
