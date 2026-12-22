"use client";

import { Ban, CircleSlash } from "lucide-react";
import { activeAt, policyFor } from "@/lib/passes";
import { getDestination, placeGroups } from "@/lib/school";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities } from "@/state/demo";
import { LEVEL_META, cx } from "./ui";

/**
 * One-line availability for a destination: closures first, then facility status
 * for bathrooms (anonymous estimate) or pass load for other destinations.
 */
export function DestinationAvailability({ id, showLimit, limitMin, centered }: { id: string; showLimit?: boolean; limitMin?: number; /** For small tiles: wraps in the middle, without a separator. */ centered?: boolean }) {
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
      <span className={cx("flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2", centered && "justify-center")}>
        <span className="inline-flex items-center gap-1">
          <m.icon className={cx("size-3.5 shrink-0", f.level === "normal" ? "text-good-ink" : f.level === "busy" ? "text-warn-ink" : "text-crit-ink")} aria-hidden />
          <span className="font-semibold">{full ? "At pass limit" : m.label}</span>
        </span>
        <span className="text-ink-3">
          {showPct ? `${centered ? "" : "· "}${Math.round(f.utilization)}% full` : ""}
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

/** Menu options for every place, with bathrooms separated by gender. */
export function PlaceOptions() {
  return placeGroups().map((g) => (
    <optgroup key={g.key} label={g.label}>
      {g.places.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </optgroup>
  ));
}

/** Heading row between groups in a table. */
export function GroupRow({ label, colSpan, className }: { label: string; colSpan: number; className?: string }) {
  return (
    <tr className="border-t border-line bg-canvas/50">
      <th scope="rowgroup" colSpan={colSpan} className={cx("py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-3", className ?? "px-4")}>
        {label}
      </th>
    </tr>
  );
}

/** Heading between groups in a list or grid. */
export function GroupHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">{children}</h3>;
}
