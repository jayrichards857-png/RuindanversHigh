"use client";

import { Info, Lightbulb, ShieldCheck, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { averageOccupancy } from "@/lib/facility";
import { buildInsights, type Insight } from "@/lib/insights";
import { policyFor } from "@/lib/passes";
import { DESTINATIONS, FACILITIES, FLOOR_LABEL, getFacility } from "@/lib/school";
import type { FacilityId } from "@/lib/types";
import { useDemo, useFacilities, useNow, useSession } from "@/state/demo";
import { Sparkline } from "./charts";
import { DestinationIcon } from "./passes";
import { Badge, FloorDot, LevelBadge, Meter, cx, floorColor } from "./ui";

/** `about`: bathrooms have doorway sensors. Cameras are only in hallways and other shared areas. */
export function SimulationBanner({ compact, about = "cameras" }: { compact?: boolean; about?: "cameras" | "doorways" }) {
  return (
    <div
      role="note"
      className={cx(
        "flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-navy-700/20 bg-navy-900 text-white",
        compact ? "px-3 py-2" : "px-4 py-3",
      )}
    >
      <span className="relative grid size-6 shrink-0 place-items-center rounded-md bg-white/10">
        <Info className="size-3.5" aria-hidden />
      </span>
      <span className={cx("font-bold tracking-wide", compact ? "text-[11px]" : "text-xs sm:text-[13px]")}>
        {about === "doorways" ? "SIMULATED DOORWAY SENSORS — NO LIVE SENSOR CONNECTION." : "SIMULATED CAMERA ANALYTICS — NO LIVE CAMERA CONNECTION."}
      </span>
      {!compact && <span className="text-xs text-navy-200">{about === "doorways" ? "All counts are simulated. Bathrooms and their entrances never have a camera, not even in this demo." : "All camera visuals and readings are simulated. No real cameras, images or student data are being used."}</span>}
    </div>
  );
}

/** Detailed per-floor monitoring card used on the admin command center. */
export function FacilityCard({ id }: { id: FacilityId }) {
  const { state } = useDemo();
  const now = useNow();
  const f = useFacilities()[id];
  const meta = getFacility(id);
  const recent = f.history.slice(-45);
  const passesHere = state.passes.filter((p) => p.status === "active" && p.destinationId === id).length;
  const avg = averageOccupancy(f.history, now - 60 * 60_000);
  return (
    <div className={cx("min-w-0 rounded-2xl border bg-white p-4", f.level === "congested" ? "border-crit/45" : f.level === "busy" ? "border-warn/60" : "border-line")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FloorDot floor={meta.floor} />
            <h3 className="truncate text-sm font-semibold text-ink">{meta.name}</h3>
          </div>
          <div className="mt-0.5 text-xs text-ink-3">{meta.sensorId || "Doorway sensor"} · counts at the door</div>
        </div>
        <LevelBadge level={f.level} />
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <div>
          <div className="font-display text-[32px] font-bold leading-none tracking-tight text-ink">
            {f.occupancy}
            <span className="text-lg font-semibold text-ink-3"> / {f.capacity}</span>
          </div>
          <div className="mt-1 text-xs text-ink-3">estimated occupancy</div>
        </div>
        <div className="text-right">
          <div className="tabular text-lg font-semibold text-ink">{Math.round(f.utilization)}%</div>
          <div className="text-xs text-ink-3">of capacity</div>
        </div>
      </div>
      <div className="mt-3">
        <Meter
          value={f.utilization}
          level={f.level}
          busyPct={state.settings.busyThresholdPct}
          congestedPct={state.settings.congestedThresholdPct}
          label={`${meta.name} capacity utilization`}
        />
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          { k: "Entries today", v: f.entriesToday },
          { k: "Exits today", v: f.exitsToday },
          { k: "Avg last hour", v: avg.toFixed(1) },
        ].map((x) => (
          <div key={x.k} className="rounded-lg bg-canvas px-1 py-2">
            <dd className="tabular text-sm font-semibold text-ink">{x.v}</dd>
            <dt className="text-[11px] text-ink-3">{x.k}</dt>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <div className="mb-1 flex items-center justify-between text-[11px] text-ink-3">
          <span>Occupancy, last 45 min</span>
          <span className="inline-flex items-center gap-1">
            <svg width="14" height="4" aria-hidden>
              <line x1="0" y1="2" x2="14" y2="2" stroke="var(--color-ink-3)" strokeWidth="1.25" strokeDasharray="4 3" />
            </svg>
            typical
          </span>
        </div>
        <Sparkline
          values={recent.map((s) => s.occupancy)}
          baseline={recent.map((s) => s.baseline)}
          color={floorColor(meta.floor)}
          max={f.capacity + 1}
          ariaLabel={`${meta.name} occupancy over the last 45 minutes, now ${f.occupancy}`}
        />
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-2">
        <span>Authorized passes to here</span>
        <span className="tabular font-semibold text-ink">{passesHere}</span>
      </div>
    </div>
  );
}

/** Compact, privacy-safe availability list (students and teachers). */
export function FacilityAvailability() {
  const simulated = useSession().simMode === "simulated";
  const facilities = useFacilities();
  const { state } = useDemo();
  const quietest = FACILITIES.map((m) => facilities[m.id]).sort((a, b) => a.utilization - b.utilization)[0];
  return (
    <div>
      <ul className="space-y-3">
        {FACILITIES.map((m) => {
          const f = facilities[m.id];
          return (
            <li key={m.id}>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
                  <FloorDot floor={m.floor} />
                  <span className="truncate">{m.name}</span>
                </span>
                <LevelBadge level={f.level} />
              </div>
              <Meter
                value={f.utilization}
                level={f.level}
                busyPct={state.settings.busyThresholdPct}
                congestedPct={state.settings.congestedThresholdPct}
                label={`${m.name} utilization`}
                size="sm"
              />
            </li>
          );
        })}
      </ul>
      <p className="mt-4 rounded-lg bg-brand-50 px-3 py-2 text-[13px] text-brand-700">
        Quietest right now: <span className="font-semibold">{getFacility(quietest.id).name}</span>
      </p>
      <p className="mt-2 text-xs text-ink-3">
        Based on anonymous{simulated ? ", simulated" : ""} occupancy estimates. RealPass never identifies who is inside a facility.
      </p>
    </div>
  );
}

const INSIGHT_ICON: Record<Insight["severity"], LucideIcon> = { info: Lightbulb, warning: Sparkles, critical: TriangleAlert };

export function useInsights(): Insight[] {
  const f = useFacilities();
  return buildInsights(f);
}

export function InsightCard({ insight }: { insight: Insight }) {
  const Icon = INSIGHT_ICON[insight.severity];
  const tone = {
    info: "border-line bg-white",
    warning: "border-warn/60 bg-warn-bg/50",
    critical: "border-crit/35 bg-crit-bg/60",
  }[insight.severity];
  const iconTone = { info: "bg-brand-50 text-brand-600", warning: "bg-warn-bg text-warn-ink", critical: "bg-crit-bg text-crit-ink" }[insight.severity];
  return (
    <div className={cx("rounded-xl border p-4", tone)}>
      <div className="flex items-start gap-3">
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg", iconTone)}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge tone="navy" icon={Sparkles}>RealPass Insight · simulated</Badge>
            {insight.severity !== "info" && (
              <Badge tone={insight.severity === "critical" ? "crit" : "warn"}>{insight.severity === "critical" ? "Action suggested" : "Above normal"}</Badge>
            )}
          </div>
          <p className="text-[15px] font-semibold text-ink">{insight.title}</p>
          <p className="mt-1 text-[13px] text-ink-2">{insight.detail}</p>
          {insight.recommendation && <p className="mt-2 text-[13px] text-ink">{insight.recommendation}</p>}
        </div>
      </div>
    </div>
  );
}

/** Destination capacity for teachers: pass limits plus aggregate facility status. */
export function DestinationCapacity() {
  const { state } = useDemo();
  const facilities = useFacilities();
  return (
    <ul className="divide-y divide-line">
      {DESTINATIONS.map((d) => {
        const policy = policyFor(state.settings, d.id);
        const out = state.passes.filter((p) => p.status === "active" && p.destinationId === d.id).length;
        const full = out >= policy.maxConcurrent;
        const f = d.facilityId ? facilities[d.facilityId] : undefined;
        return (
          <li key={d.id} className="flex items-center gap-3 py-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-canvas text-ink-2">
              <DestinationIcon id={d.id} className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-ink">{d.name}</div>
              <div className="text-xs text-ink-3">
                {FLOOR_LABEL[d.floor]} · {policy.timeLimitMin} min limit
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={cx("tabular text-sm font-semibold", full ? "text-crit-ink" : "text-ink")}>
                {out}/{policy.maxConcurrent}
                <span className="font-normal text-ink-3"> passes</span>
              </span>
              {f ? <LevelBadge level={f.level} /> : <Badge tone={full ? "crit" : "neutral"}>{full ? "At pass limit" : "Open"}</Badge>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function PrivacySafeguards({ columns = 1 }: { columns?: 1 | 2 }) {
  const simulated = useSession().simMode === "simulated";
  const hours = useDemo().state.settings.privacy.anonymousEventRetentionHours;
  const items = [
    ["Public areas only", simulated ? "Simulated cameras watch public hallways and stairwells. Bathrooms have a doorway sensor with light beams instead: no camera is placed or simulated in a bathroom, at its entrance or in any other private space." : "Bathrooms only have a doorway sensor without a camera, on the hallway side. Cameras can only be used in shared areas such as hallways and stairwells, after a named administrator confirmed that no bathroom, bathroom entrance or changing area is in view."],
    ["No facial recognition", "The system does not detect, store or compare faces."],
    ["No biometric identification", "No gait, body, voice or other biometric signatures are collected."],
    ["Anonymous aggregate events", "The only outputs are entry and exit counts, occupancy estimates, and how long anonymous figures stay in a hallway watch area."],
    ["Never linked to students", "Counts are compared only with the total number of passes. They are never matched to a pass, a schedule or a student record."],
    ["No bathroom histories", "15 minutes after a bathroom pass ends, no screen shows whose it was. A day later the database has forgotten it too."],
    ["Short retention", simulated ? "Designed for counts to be aggregated by minute; raw events would roll off after 24 hours." : `Single counts are deleted after ${hours} ${hours === 1 ? "hour" : "hours"} (Settings, Privacy).`],
  ];
  return (
    <ul className={cx("grid gap-3", columns === 2 && "sm:grid-cols-2")}>
      {items.map(([t, d]) => (
        <li key={t} className="flex gap-2.5">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-good-ink" aria-hidden />
          <div>
            <div className="text-sm font-semibold text-ink">{t}</div>
            <div className="text-[13px] text-ink-3">{d}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
