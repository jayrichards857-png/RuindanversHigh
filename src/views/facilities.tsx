"use client";

import { ArrowDownRight, ArrowUpRight, Cctv, ClipboardList, DoorClosed, Gauge, Medal, TrendingDown } from "lucide-react";
import { useMemo, useState } from "react";
import { ChartCard, ColumnChart, CsvExportContext, LegendItem, LineChart, type Series } from "@/components/charts";
import { floorColor } from "@/components/facility";
import { useInspector } from "@/components/inspector";
import { Field, Select, useToast } from "@/components/overlay";
import { DestinationIcon } from "@/components/passes";
import { Badge, Card, FloorDot, PageHeader, Segmented, cx } from "@/components/ui";
import { BLOCKS, SCHOOL_DAY_MIN, SLOT_STARTS, historyBefore, quantile, type DayRecord } from "@/lib/analytics";
import { DEFAULT_CAPACITY, DESTINATIONS, FACILITIES, FLOOR_LABEL, getDestination } from "@/lib/school";
import type { FacilityId } from "@/lib/types";
import { useDestinationStatus } from "@/views/building";
import { useDemo, useFacilities, useNow } from "@/state/demo";

type Range = "week" | "month" | "quarter";
const RANGE_DAYS: Record<Range, number> = { week: 5, month: 20, quarter: 60 };
const RANGE_LABEL: Record<Range, string> = { week: "Last 5 school days", month: "Last 4 weeks", quarter: "Last 12 weeks" };
/** Share of capacity at which a bathroom counts as congested in this module. */
const CONGESTED = 0.75;
const COLOR_A = "#1a3366";
const COLOR_B = "#f47230";
const PREV_COLOR = "#9fb1d1";
const CUR_COLOR = "#1a3366";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
const weekLabel = (ms: number) => `Wk of ${dayLabel(ms)}`;
const isFacility = (id: string): id is FacilityId => FACILITIES.some((f) => f.id === id);

function SourceBadge({ kind }: { kind: "pass" | "facility" | "status" }) {
  if (kind === "pass") return <Badge tone="navy" icon={ClipboardList}>Pass records</Badge>;
  if (kind === "facility") return <Badge tone="brand" icon={Cctv}>Anonymous facility counts</Badge>;
  return <Badge tone="neutral" icon={DoorClosed}>Status history</Badge>;
}

function bucketize(days: DayRecord[], weekly: boolean) {
  if (!weekly) return days.map((d) => ({ key: d.date, days: [d] }));
  const map = new Map<number, DayRecord[]>();
  for (const d of days) {
    const dt = new Date(d.date);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = dt.getTime();
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([key, ds]) => ({ key, days: ds }));
}

/** Per-destination summary over a set of days. */
function summarize(days: DayRecord[]) {
  const n = Math.max(1, days.length);
  return DESTINATIONS.map((d) => {
    const total = sum(days.map((x) => sum(x.passesByDest[d.id])));
    const byBlock = BLOCKS.map((_, i) => sum(days.map((x) => x.passesByDest[d.id][i])) / n);
    const durations = days.flatMap((x) => x.durations.filter((y) => y.dest === d.id).map((y) => y.minutes)).sort((a, b) => a - b);
    const unavailable = sum(days.map((x) => x.unavailableMin[d.id]));
    const closures = sum(days.map((x) => x.closures[d.id]));
    const facility = isFacility(d.id) ? d.id : null;
    const occ = facility ? mean(days.flatMap((x) => x.occBySlot[facility])) : null;
    const peak = facility ? Math.max(...BLOCKS.map((_, i) => mean(days.map((x) => x.occByBlock[facility][i])))) : null;
    const busiest = byBlock.indexOf(Math.max(...byBlock));
    return {
      id: d.id,
      perDay: total / n,
      total,
      byBlock,
      median: quantile(durations, 0.5),
      availability: 1 - unavailable / (SCHOOL_DAY_MIN * n),
      unavailable,
      closures,
      occ,
      peak,
      busiest: BLOCKS[busiest]?.label ?? "—",
    };
  });
}
type Summary = ReturnType<typeof summarize>[number];

/** Share of 10-minute slots in which a bathroom averaged at least 75% of capacity, by floor and period. */
function congestion(days: DayRecord[]) {
  return FACILITIES.map((f) => {
    const cap = DEFAULT_CAPACITY[f.id];
    const byBlock = BLOCKS.map((b) => {
      let hit = 0;
      let total = 0;
      SLOT_STARTS.forEach((s, si) => {
        if (s < b.start || s >= b.end) return;
        for (const d of days) {
          total++;
          if (d.occBySlot[f.id][si] >= CONGESTED * cap) hit++;
        }
      });
      return total ? (hit / total) * 100 : 0;
    });
    let hit = 0;
    let total = 0;
    for (const d of days) for (const v of d.occBySlot[f.id]) {
      total++;
      if (v >= CONGESTED * cap) hit++;
    }
    return { f, byBlock, overall: total ? (hit / total) * 100 : 0 };
  });
}

export function FacilityIntelligenceView() {
  const toast = useToast();
  const exportCtx = useMemo(() => ({ enabled: true, prefix: "passsmart-facilities", notify: (m: string) => toast(m, "info") }), [toast]);
  return (
    <CsvExportContext.Provider value={exportCtx}>
      <FacilityBody />
    </CsvExportContext.Provider>
  );
}

function FacilityBody() {
  const now = useNow();
  const [range, setRange] = useState<Range>("month");
  const midnight = useMemo(() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [now]);
  const all = useMemo(() => historyBefore(new Date(midnight), 120), [midnight]);
  const n = RANGE_DAYS[range];
  const cur = useMemo(() => all.slice(-n), [all, n]);
  const prev = useMemo(() => all.slice(-2 * n, -n), [all, n]);
  const summary = useMemo(() => summarize(cur), [cur]);
  const prevSummary = useMemo(() => summarize(prev), [prev]);
  const floors = useMemo(() => congestion(cur), [cur]);
  const weekly = range === "quarter";

  const ranked = [...summary].sort((a, b) => b.perDay - a.perDay);
  const most = ranked[0];
  const least = ranked[ranked.length - 1];
  const bathrooms = summary.filter((s) => s.occ !== null);
  const avgOcc = mean(bathrooms.map((s) => s.occ ?? 0));
  const avgCap = mean(FACILITIES.map((f) => DEFAULT_CAPACITY[f.id]));
  const worstFloor = [...floors].sort((a, b) => b.overall - a.overall)[0];
  const availability = mean(summary.map((s) => s.availability));
  const closures = sum(summary.map((s) => s.closures));

  return (
    <>
      <PageHeader
        title="Facility intelligence"
        description="How each destination is used, how crowded each floor gets, and how often places were unavailable. Pass counts come from pass records; occupancy comes only from anonymous bathroom entrance counts. The two are never matched to each other."
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Segmented<Range>
          label="Date range"
          value={range}
          onChange={setRange}
          options={[
            { value: "week", label: "Last 5 days" },
            { value: "month", label: "Last 4 weeks" },
            { value: "quarter", label: "Last 12 weeks" },
          ]}
        />
        <span className="text-[13px] text-ink-3">
          {RANGE_LABEL[range]} · compared with the {n} school days before · fictional demo history plus today&apos;s live demo
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi icon={Medal} label="Most used destination" value={getDestination(most.id).shortName} sub={`${most.perDay.toFixed(0)} passes a day`} source="pass" />
        <Kpi icon={TrendingDown} label="Least used destination" value={getDestination(least.id).shortName} sub={`${least.perDay.toFixed(0)} passes a day`} source="pass" />
        <Kpi icon={Gauge} label="Average bathroom occupancy" value={`${avgOcc.toFixed(1)} people`} sub={`${((avgOcc / avgCap) * 100).toFixed(0)}% of average capacity, school hours`} source="facility" />
        <Kpi
          icon={Cctv}
          label="Most congested floor"
          value={FLOOR_LABEL[worstFloor.f.floor]}
          sub={`${worstFloor.overall.toFixed(0)}% of school time at ${CONGESTED * 100}%+ of capacity`}
          source="facility"
        />
        <Kpi icon={DoorClosed} label="Destination availability" value={`${(availability * 100).toFixed(1)}%`} sub={`${closures} closure${closures === 1 ? "" : "s"} in range, all destinations`} source="status" />
      </div>

      <LiveToday />

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <UsageRanking ranked={ranked} prev={prevSummary} days={cur.length} />
        <Availability summary={summary} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <FloorCongestion floors={floors} />
        <UsageByPeriod summary={summary} />
      </div>

      <div className="mt-6">
        <TrendVsPrevious summary={summary} prev={prevSummary} n={n} />
      </div>

      <div className="mt-6">
        <Comparison days={cur} weekly={weekly} summary={summary} />
      </div>
    </>
  );
}

function Kpi({ label, value, sub, icon: Icon, source }: { label: string; value: string; sub: string; icon: typeof Gauge; source: "pass" | "facility" | "status" }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(16,37,79,0.05)]">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">{label}</span>
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg", source === "pass" ? "bg-navy-800 text-white" : source === "facility" ? "bg-brand-50 text-brand-600" : "bg-canvas text-ink-2")}>
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      <div className="mt-1 truncate font-display text-[24px] font-bold leading-tight tracking-tight text-ink">{value}</div>
      <div className="mt-1.5 text-[13px] text-ink-3">{sub}</div>
    </div>
  );
}

/* ------------------------------ Live today ------------------------------ */

function LiveStatus({ id }: { id: string }) {
  const s = useDestinationStatus(id);
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

function LiveToday() {
  const { state } = useDemo();
  const facilities = useFacilities();
  const now = useNow();
  const inspector = useInspector();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const start = dayStart.getTime();
  const rows = DESTINATIONS.map((d) => {
    const today = state.passes.filter((p) => p.destinationId === d.id && (p.startedAt ?? 0) >= start);
    const out = today.filter((p) => p.status === "active").length;
    const closedMin = unavailableToday(state.audit, d.id, start, now);
    const f = isFacility(d.id) ? facilities[d.id] : null;
    return { d, started: today.length, out, closedMin, f, policy: state.settings.policies[d.id] };
  });
  return (
    <Card
      className="mt-6"
      title="Today, live"
      subtitle="From the running demo: the same passes and status changes every role sees. Bathroom occupancy is the anonymous estimate with its confidence."
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto scroll-thin">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="border-y border-line bg-canvas text-left text-ink-2">
              <th scope="col" className="px-5 py-2 font-semibold">Destination</th>
              <th scope="col" className="px-3 py-2 font-semibold">Status</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Out now</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Passes started today</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Unavailable today</th>
              <th scope="col" className="px-5 py-2 text-right font-semibold">Occupancy estimate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.d.id} className="border-b border-line last:border-0">
                <td className="px-5 py-2.5">
                  <button type="button" onClick={() => inspector.open({ kind: "destination", id: r.d.id })} className="flex items-center gap-2 text-left font-medium text-ink hover:text-brand-600">
                    <DestinationIcon id={r.d.id} className="size-4 text-ink-3" />
                    <span>{r.d.shortName}</span>
                    <span className="text-xs font-normal text-ink-3">· {FLOOR_LABEL[r.d.floor]}</span>
                  </button>
                </td>
                <td className="px-3 py-2.5">
                  <LiveStatus id={r.d.id} />
                </td>
                <td className="tabular px-3 py-2.5 text-right">
                  {r.out} / {r.policy.maxConcurrent}
                </td>
                <td className="tabular px-3 py-2.5 text-right">{r.started}</td>
                <td className="tabular px-3 py-2.5 text-right">{r.closedMin ? `${r.closedMin} min` : "—"}</td>
                <td className="px-5 py-2.5 text-right">
                  {r.f ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="tabular font-semibold text-ink">
                        {r.f.occupancy} / {r.f.capacity}
                      </span>
                      <Badge tone={r.f.confidence.level === "high" ? "good" : r.f.confidence.level === "medium" ? "brand" : r.f.confidence.level === "low" ? "warn" : "muted"}>
                        {r.f.confidence.level === "insufficient" ? "Insufficient data" : `${r.f.confidence.level[0].toUpperCase()}${r.f.confidence.level.slice(1)} confidence`}
                      </Badge>
                    </span>
                  ) : (
                    <span className="text-xs text-ink-3">No entrance counter</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Minutes today that a destination spent closed or unavailable, from the immutable audit log. */
function unavailableToday(audit: { at: number; action: string; destinationId?: string; prev?: string; next?: string }[], id: string, start: number, now: number) {
  const changes = audit.filter((a) => a.action === "destination.status" && a.destinationId === id && a.at >= start && a.at <= now).sort((a, b) => a.at - b.at);
  if (!changes.length) return 0;
  let down = changes[0].prev !== "Available";
  let since = start;
  let total = 0;
  for (const c of changes) {
    if (down) total += c.at - since;
    down = c.next !== "Available";
    since = c.at;
  }
  if (down) total += now - since;
  return Math.round(total / 60_000);
}

/* -------------------------------- Ranking ------------------------------- */

function UsageRanking({ ranked, prev, days }: { ranked: Summary[]; prev: Summary[]; days: number }) {
  const max = Math.max(...ranked.map((r) => r.perDay), 1);
  const total = sum(ranked.map((r) => r.total));
  return (
    <ChartCard
      title="Most and least used destinations"
      subtitle={`Average passes per school day, ${days} days`}
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [
          { key: "r", label: "Rank" },
          { key: "d", label: "Destination" },
          { key: "p", label: "Passes per day", align: "right" },
          { key: "s", label: "Share", align: "right" },
          { key: "c", label: "Change vs previous", align: "right" },
          { key: "m", label: "Median pass (min)", align: "right" },
        ],
        rows: ranked.map((r, i) => {
          const p = prev.find((x) => x.id === r.id)!;
          return {
            r: i + 1,
            d: getDestination(r.id).shortName,
            p: r.perDay.toFixed(1),
            s: `${((r.total / total) * 100).toFixed(0)}%`,
            c: p.perDay ? `${(((r.perDay - p.perDay) / p.perDay) * 100).toFixed(1)}%` : "—",
            m: r.median.toFixed(1),
          };
        }),
      }}
      footnote="Median pass duration is a pass-record measure (approval to return). It is not time spent inside a destination."
    >
      <ol className="space-y-3">
        {ranked.map((r, i) => {
          const d = getDestination(r.id);
          const p = prev.find((x) => x.id === r.id)!;
          const change = p.perDay ? ((r.perDay - p.perDay) / p.perDay) * 100 : 0;
          const tag = i === 0 ? "Most used" : i === ranked.length - 1 ? "Least used" : null;
          return (
            <li key={r.id} title={`${d.shortName}: ${r.perDay.toFixed(1)} passes per day, ${((r.total / total) * 100).toFixed(0)}% of passes, median ${r.median.toFixed(1)} min`}>
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="flex items-center gap-2 font-medium text-ink">
                  <span className="tabular w-4 text-xs text-ink-3">{i + 1}</span>
                  <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                  {d.shortName}
                  {tag && <Badge tone={i === 0 ? "navy" : "muted"}>{tag}</Badge>}
                </span>
                <span className="flex items-center gap-2 text-xs text-ink-3">
                  {((r.total / total) * 100).toFixed(0)}% of passes
                  <Change pct={change} />
                </span>
              </div>
              <div className="flex items-center gap-3 pl-6">
                <div className="h-5 flex-1">
                  <div className="h-full rounded-r-[4px] bg-navy-700" style={{ width: `${(r.perDay / max) * 100}%` }} role="img" aria-label={`${d.shortName}: ${r.perDay.toFixed(1)} passes per day`} />
                </div>
                <span className="tabular w-12 text-right text-sm font-semibold text-ink">{r.perDay.toFixed(1)}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </ChartCard>
  );
}

function Change({ pct }: { pct: number }) {
  if (Math.abs(pct) < 1) return <span className="font-semibold text-ink-3">±0%</span>;
  const Icon = pct > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center font-semibold text-ink-2">
      <Icon className="size-3.5" aria-hidden />
      {Math.abs(pct).toFixed(0)}%
    </span>
  );
}

/* ------------------------------ Availability ---------------------------- */

function Availability({ summary }: { summary: Summary[] }) {
  const rows = [...summary].sort((a, b) => a.availability - b.availability);
  return (
    <ChartCard
      title="Availability by destination"
      subtitle="Share of school hours each destination was open"
      action={<SourceBadge kind="status" />}
      table={{
        columns: [
          { key: "d", label: "Destination" },
          { key: "a", label: "Open", align: "right" },
          { key: "u", label: "Unavailable (min)", align: "right" },
          { key: "c", label: "Closures", align: "right" },
        ],
        rows: rows.map((r) => ({ d: getDestination(r.id).shortName, a: `${(r.availability * 100).toFixed(1)}%`, u: r.unavailable, c: r.closures })),
      }}
      footnote="Closures in the history are fictional (maintenance, nurse coverage, library class bookings). Today's closures come from the live demo and its audit log."
    >
      <ul className="space-y-3">
        {rows.map((r) => {
          const d = getDestination(r.id);
          const pct = r.availability * 100;
          return (
            <li key={r.id} title={`${d.shortName}: open ${pct.toFixed(1)}% of school hours, ${r.closures} closures, ${r.unavailable} minutes unavailable`}>
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="flex items-center gap-2 font-medium text-ink">
                  <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                  {d.shortName}
                </span>
                <span className="text-xs text-ink-3">
                  {r.closures} closure{r.closures === 1 ? "" : "s"} · {r.unavailable} min
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-crit-bg">
                  <div className={cx("h-full rounded-full", pct >= 99 ? "bg-good" : pct >= 97 ? "bg-warn" : "bg-serious")} style={{ width: `${pct}%` }} role="img" aria-label={`${d.shortName}: open ${pct.toFixed(1)}%`} />
                </div>
                <span className="tabular w-14 text-right text-sm font-semibold text-ink">{pct.toFixed(1)}%</span>
              </div>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

/* ------------------------------ Congestion ------------------------------ */

function FloorCongestion({ floors }: { floors: ReturnType<typeof congestion> }) {
  const series: Series[] = floors.map((x) => ({ id: x.f.id, label: FLOOR_LABEL[x.f.floor], color: floorColor(x.f.floor), values: x.byBlock.map((v) => Math.round(v)) }));
  return (
    <ChartCard
      title="Congestion by floor"
      subtitle={`Share of each period a bathroom averaged ${CONGESTED * 100}% of capacity or more`}
      action={<SourceBadge kind="facility" />}
      legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} />)}
      table={{
        columns: [{ key: "b", label: "Period" }, ...series.map((s) => ({ key: s.id, label: s.label, align: "right" as const }))],
        rows: BLOCKS.map((b, i) => ({ b: b.label, ...Object.fromEntries(series.map((s) => [s.id, `${s.values[i]}%`])) })),
      }}
      footnote="Anonymous entrance counts, averaged over 10-minute intervals. Congestion describes a place, never a person."
    >
      <ColumnChart categories={BLOCKS.map((b) => b.label.replace("Period ", "P"))} series={series} yFormat={(v) => `${v}%`} ariaLabel="Column chart of congestion by floor and period" />
    </ChartCard>
  );
}

function UsageByPeriod({ summary }: { summary: Summary[] }) {
  const [dest, setDest] = useState("all");
  const values = BLOCKS.map((_, i) => (dest === "all" ? sum(summary.map((s) => s.byBlock[i])) : summary.find((s) => s.id === dest)!.byBlock[i]));
  const label = dest === "all" ? "All destinations" : getDestination(dest).shortName;
  return (
    <ChartCard
      title="Usage by period"
      subtitle={`Average passes per day in each period · ${label}`}
      action={
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <span className="sr-only">Destination</span>
          <Select value={dest} onChange={(e) => setDest(e.target.value)} className="h-8 w-auto text-xs" aria-label="Usage by period destination">
            <option value="all">All destinations</option>
            {DESTINATIONS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.shortName}
              </option>
            ))}
          </Select>
        </label>
      }
      table={{
        columns: [
          { key: "b", label: "Period" },
          { key: "v", label: `${label}: passes per day`, align: "right" },
        ],
        rows: BLOCKS.map((b, i) => ({ b: b.label, v: values[i].toFixed(1) })),
      }}
      footnote="Pass records. Lunch is shorter and shifts demand toward the library and nurse."
    >
      <ColumnChart categories={BLOCKS.map((b) => b.label.replace("Period ", "P"))} series={[{ id: "v", label, color: CUR_COLOR, values: values.map((v) => Math.round(v * 10) / 10) }]} ariaLabel={`Column chart of passes per period, ${label}`} />
    </ChartCard>
  );
}

/* --------------------------------- Trends -------------------------------- */

function TrendVsPrevious({ summary, prev, n }: { summary: Summary[]; prev: Summary[]; n: number }) {
  const cats = summary.map((s) => getDestination(s.id).shortName);
  const series: Series[] = [
    { id: "prev", label: `Previous ${n} days`, color: PREV_COLOR, values: prev.map((s) => Math.round(s.perDay * 10) / 10) },
    { id: "cur", label: `Selected range`, color: CUR_COLOR, values: summary.map((s) => Math.round(s.perDay * 10) / 10) },
  ];
  return (
    <ChartCard
      title="Trend: passes per day vs the previous period"
      subtitle="Every destination, same number of school days"
      action={<SourceBadge kind="pass" />}
      legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} />)}
      table={{
        columns: [
          { key: "d", label: "Destination" },
          { key: "p", label: `Previous ${n} days`, align: "right" },
          { key: "c", label: "Selected range", align: "right" },
          { key: "x", label: "Change", align: "right" },
        ],
        rows: summary.map((s, i) => ({
          d: cats[i],
          p: prev[i].perDay.toFixed(1),
          c: s.perDay.toFixed(1),
          x: prev[i].perDay ? `${(((s.perDay - prev[i].perDay) / prev[i].perDay) * 100).toFixed(1)}%` : "—",
        })),
      }}
    >
      <ColumnChart categories={cats} series={series} ariaLabel="Column chart comparing passes per day with the previous period" labelMax={false} />
    </ChartCard>
  );
}

/* ------------------------------- Comparison ------------------------------ */

function Comparison({ days, weekly, summary }: { days: DayRecord[]; weekly: boolean; summary: Summary[] }) {
  const [a, setA] = useState("bath-2");
  const [b, setB] = useState("bath-1");
  const sa = summary.find((s) => s.id === a)!;
  const sb = summary.find((s) => s.id === b)!;
  const da = getDestination(a);
  const db = getDestination(b);
  const buckets = bucketize(days, weekly);
  const x = buckets.map((k) => k.key);
  const fmt = weekly ? weekLabel : dayLabel;
  const line = (id: string) => buckets.map((k) => sum(k.days.map((d) => sum(d.passesByDest[id]))));
  const series: Series[] = [
    { id: "a", label: da.shortName, color: COLOR_A, values: line(a) },
    { id: "b", label: a === b ? `${db.shortName} (same)` : db.shortName, color: COLOR_B, values: line(b) },
  ];
  const metrics: { label: string; source: "pass" | "facility" | "status"; get: (s: Summary) => string }[] = [
    { label: "Passes per day", source: "pass", get: (s) => s.perDay.toFixed(1) },
    { label: "Median pass duration", source: "pass", get: (s) => `${s.median.toFixed(1)} min` },
    { label: "Busiest period", source: "pass", get: (s) => s.busiest },
    { label: "Open during school hours", source: "status", get: (s) => `${(s.availability * 100).toFixed(1)}%` },
    { label: "Closures", source: "status", get: (s) => String(s.closures) },
    { label: "Average occupancy", source: "facility", get: (s) => (s.occ === null ? "No entrance counter" : `${s.occ.toFixed(1)} of ${DEFAULT_CAPACITY[s.id as FacilityId]}`) },
    { label: "Busiest-period occupancy", source: "facility", get: (s) => (s.peak === null ? "No entrance counter" : `${s.peak.toFixed(1)} people`) },
  ];
  return (
    <Card title="Compare two destinations" subtitle="Pick any two. Pass measures and occupancy measures are listed separately.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={<span className="flex items-center gap-2"><span className="size-2.5 rounded-[3px]" style={{ background: COLOR_A }} aria-hidden />Destination A</span>}>
          <Select value={a} onChange={(e) => setA(e.target.value)}>
            {DESTINATIONS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={<span className="flex items-center gap-2"><span className="size-2.5 rounded-[3px]" style={{ background: COLOR_B }} aria-hidden />Destination B</span>}>
          <Select value={b} onChange={(e) => setB(e.target.value)}>
            {DESTINATIONS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="overflow-x-auto rounded-xl border border-line scroll-thin">
          <table className="w-full min-w-[420px] text-[13px]">
            <caption className="sr-only">Comparison of {da.name} and {db.name}</caption>
            <thead className="bg-canvas">
              <tr className="text-left text-ink-2">
                <th scope="col" className="px-3 py-2 font-semibold">Measure</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">{da.shortName}</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">{db.shortName}</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => (
                <tr key={m.label} className="border-t border-line">
                  <th scope="row" className="px-3 py-2 text-left font-medium text-ink">
                    {m.label}
                    <span className="ml-1.5 text-[11px] font-normal text-ink-3">{m.source === "pass" ? "pass records" : m.source === "facility" ? "anonymous counts" : "status history"}</span>
                  </th>
                  <td className="tabular px-3 py-2 text-right text-ink">{m.get(sa)}</td>
                  <td className="tabular px-3 py-2 text-right text-ink">{m.get(sb)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ChartCard
          className="border-0 p-0 shadow-none"
          title={weekly ? "Weekly passes" : "Daily passes"}
          subtitle={`${da.shortName} vs ${db.shortName}`}
          legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} shape="line" />)}
          table={{
            columns: [
              { key: "d", label: weekly ? "Week" : "Day" },
              { key: "a", label: da.shortName, align: "right" },
              { key: "b", label: db.shortName, align: "right" },
            ],
            rows: x.map((k, i) => ({ d: fmt(k), a: series[0].values[i], b: series[1].values[i] })).reverse(),
          }}
        >
          <LineChart x={x} series={series} height={220} xFormat={fmt} xTickCount={weekly ? 6 : 7} ariaLabel={`Line chart comparing passes at ${da.shortName} and ${db.shortName}`} />
        </ChartCard>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-ink-3">
        <FloorDot floor={da.floor} /> {FLOOR_LABEL[da.floor]}
        <span aria-hidden>·</span>
        <FloorDot floor={db.floor} /> {FLOOR_LABEL[db.floor]}
        <span aria-hidden>·</span>
        Occupancy exists only where an anonymous entrance counter is simulated (the three bathrooms).
      </div>
    </Card>
  );
}
