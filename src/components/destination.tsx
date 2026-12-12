"use client";

import { activeAt, policyFor } from "@/lib/passes";
import { getDestination } from "@/lib/school";
import { useDemo, useFacilities } from "@/state/demo";
import { LEVEL_META, cx } from "./ui";

/** One-line availability for a destination: facility status for bathrooms, pass load otherwise. */
export function DestinationAvailability({ id, showLimit }: { id: string; showLimit?: boolean }) {
  const { state } = useDemo();
  const facilities = useFacilities();
  const d = getDestination(id);
  const policy = policyFor(state.settings, id);
  const limit = showLimit ? ` · ${policy.timeLimitMin} min limit` : "";
  if (d.facilityId) {
    const f = facilities[d.facilityId];
    const m = LEVEL_META[f.level];
    return (
      <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
        <m.icon className={cx("size-3.5", f.level === "normal" ? "text-good-ink" : f.level === "busy" ? "text-warn-ink" : "text-crit-ink")} aria-hidden />
        <span className="font-semibold">{m.label}</span>
        <span className="text-ink-3">· {Math.round(f.utilization)}% full{limit}</span>
      </span>
    );
  }
  const out = activeAt(state, id);
  const full = out >= policy.maxConcurrent;
  return (
    <span className={cx("text-xs", full ? "font-semibold text-crit-ink" : "text-ink-3")}>
      {full ? "At pass limit" : `${out} of ${policy.maxConcurrent} passes in use`}
      {limit}
    </span>
  );
}
