"use client";

import { ArrowDownRight, ArrowUpRight, Cctv, ClipboardList, DoorOpen, Flame, Gauge, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { ChartCard, ColumnChart, CsvExportContext, Heatmap, LegendItem, LineChart, type Series } from "@/components/charts";
import { useToast } from "@/components/overlay";
import { floorColor } from "@/components/facility";
import { Badge, Card, FloorDot, PageHeader, Segmented, cx } from "@/components/ui";
import { BLOCKS, KIND_LIMIT, SLOT_STARTS, historyBefore, quantile, type DayRecord } from "@/lib/analytics";
import { formatNumber } from "@/lib/format";
import { DEFAULT_CAPACITY, FACILITIES, FLOOR_LABEL } from "@/lib/school";
import type { DestinationKind } from "@/lib/types";
import { useNow } from "@/state/demo";

type Range = "week" | "month" | "quarter";
const RANGE_DAYS: Record<Range, number> = { week: 5, month: 20, quarter: 60 };
const RANGE_LABEL: Record<Range, string> = { week: "Last 5 school days", month: "Last 4 weeks", quarter: "Last 12 weeks" };
const PASS_COLOR = "#1a3366"; // pass records are navy; floors keep their own hues
const KINDS: DestinationKind[] = ["bathroom", "library", "nurse", "office", "counseling"];
const KIND_LABEL: Record<DestinationKind, string> = { bathroom: "Bathrooms", library: "Library", nurse: "Nurse", office: "Main office", counseling: "Counseling" };
const OUTCOME_COLORS = { approved: "#1a3366", denied: "#6f86b3", expired: "#b4c2dc" };

const dayLabel = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
const weekLabel = (ms: number) => `Wk of ${dayLabel(ms)}`;
const minuteLabel = (m: number) => {
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  return `${((h + 11) % 12) + 1}:${mm}`;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);

function Delta({ cur, prev, goodWhenUp = false }: { cur: number; prev: number; goodWhenUp?: boolean }) {
  if (!prev) return null;
  const pct = ((cur - prev) / prev) * 100;
  const up = pct >= 0;
  const good = up === goodWhenUp;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cx("inline-flex items-center gap-0.5 font-semibold", Math.abs(pct) < 1 ? "text-ink-3" : good ? "text-good-ink" : "text-crit-ink")}>
      <Icon className="size-3.5" aria-hidden />
      {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

function Kpi({ label, value, sub, icon: Icon, kind }: { label: string; value: string; sub: React.ReactNode; icon: typeof Timer; kind: "pass" | "facility" | "mixed" }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(16,37,79,0.05)]">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">{label}</span>
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg", kind === "pass" ? "bg-navy-800 text-white" : "bg-brand-50 text-brand-600")}>
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      <div className="mt-1 font-display text-[28px] font-bold leading-tight tracking-tight text-ink">{value}</div>
      <div className="mt-1.5 text-[13px] text-ink-3">{sub}</div>
    </div>
  );
}

function SourceBadge({ kind }: { kind: "pass" | "facility" }) {
  return kind === "pass" ? (
    <Badge tone="navy" icon={ClipboardList}>Pass records</Badge>
  ) : (
    <Badge tone="brand" icon={Cctv}>Anonymous facility counts</Badge>
  );
}

export function AnalyticsView() {
  const toast = useToast();
  const exportCtx = useMemo(() => ({ enabled: true, prefix: "passsmart-analytics", notify: (m: string) => toast(m, "info") }), [toast]);
  return (
    <CsvExportContext.Provider value={exportCtx}>
      <AnalyticsBody />
    </CsvExportContext.Provider>
  );
}

function AnalyticsBody() {
  const now = useNow();
  const [range, setRange] = useState<Range>("month");
  const midnight = useMemo(() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [now]);
  const all = useMemo(() => historyBefore(new Date(midnight), 120), [midnight]);
  const n = RANGE_DAYS[range];
  const { cur, prev } = useMemo(() => ({ cur: all.slice(-n), prev: all.slice(-2 * n, -n) }), [all, n]);
  const weekly = range === "quarter";
  const lastDay = cur[cur.length - 1];

  const stats = useMemo(() => computeStats(cur), [cur]);
  const prevStats = useMemo(() => computeStats(prev), [prev]);

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Pass activity and bathroom usage over time. Pass duration comes from digital pass records; occupancy comes from anonymous facility counts. They are measured separately and never matched to each other. Every chart has a table view and CSV export."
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
          {RANGE_LABEL[range]} through {new Date(lastDay.date).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })} ·
          compared with the {n} school days before · fictional demo data
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          kind="pass"
          icon={DoorOpen}
          label="Passes issued"
          value={formatNumber(stats.passes)}
          sub={
            <>
              <Delta cur={stats.passes} prev={prevStats.passes} /> vs previous · {Math.round(stats.passes / cur.length)} per day
            </>
          }
        />
        <Kpi
          kind="pass"
          icon={Timer}
          label="Median pass duration"
          value={`${stats.medianDuration.toFixed(1)} min`}
          sub={
            <>
              <Delta cur={stats.medianDuration} prev={prevStats.medianDuration} /> · approval to return
            </>
          }
        />
        <Kpi
          kind="facility"
          icon={Cctv}
          label="Bathroom entries counted"
          value={formatNumber(stats.entries)}
          sub={
            <>
              <Delta cur={stats.entries} prev={prevStats.entries} /> vs previous · all floors
            </>
          }
        />
        <Kpi
          kind="facility"
          icon={Gauge}
          label="Average bathroom occupancy"
          value={`${stats.avgOccupancy.toFixed(1)} people`}
          sub={`${stats.avgUtil.toFixed(0)}% of capacity, school hours`}
        />
        <Kpi
          kind="facility"
          icon={Flame}
          label="Peak congestion period"
          value={stats.peak.block}
          sub={`${FLOOR_LABEL[stats.peak.floor]} · ${stats.peak.util.toFixed(0)}% average utilization`}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <TrendPasses days={cur} weekly={weekly} />
        <TrendEntries days={cur} weekly={weekly} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <UsageByFloor days={cur} />
        <PeakHeatmap days={cur} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <PassesByPeriod days={cur} />
        <OccupancyThroughDay days={cur} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <RequestOutcomes days={cur} weekly={range !== "week"} />
        <ApprovalWait days={cur} weekly={weekly} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <DestinationMix days={cur} />
        <OverLimitTrend days={cur} weekly={weekly} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <EstimateAdjustments days={cur} weekly={weekly} />
        <Card title="How to read pass time and occupancy">
          <ul className="space-y-2 text-[13px] text-ink-2">
            <li>• “Past the time limit” is a pass-record measure. It does not show where a student was or that anything was wrong.</li>
            <li>• Occupancy and entries are anonymous counts at bathroom entrances. They never identify anyone.</li>
            <li>• Estimate adjustments show how often the counter had to be reconciled, a data-quality signal for each sensor, not a behavior measure.</li>
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <DurationStats days={cur} />
        <Card title="Pass duration is not bathroom occupancy">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <div className="rounded-xl bg-navy-900 p-4 text-white">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ClipboardList className="size-4" aria-hidden /> Pass duration
              </div>
              <p className="mt-2 text-[13px] text-navy-200">
                A digital record for one student: the time from approval until the student or teacher ends the pass. It includes walking
                time and any stop along the way.
              </p>
            </div>
            <div className="rounded-xl bg-brand-50 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Cctv className="size-4 text-brand-600" aria-hidden /> Facility occupancy
              </div>
              <p className="mt-2 text-[13px] text-ink-2">
                A physical estimate for a place: anonymous entries minus exits at the entrance. It counts everyone, with or without a
                pass, and never says who.
              </p>
            </div>
          </div>
          <p className="mt-4 text-[13px] text-ink-2">
            Read them side by side, never as one number. A long pass does not mean a long bathroom visit, and a crowded bathroom does
            not mean any particular student was in it.
          </p>
        </Card>
      </div>
    </>
  );
}

function computeStats(days: DayRecord[]) {
  const durations = days.flatMap((d) => d.durations.map((x) => x.minutes)).sort((a, b) => a - b);
  const entries = sum(days.flatMap((d) => FACILITIES.map((f) => d.entries[f.id])));
  // utilization per floor x block
  let peak = { block: BLOCKS[0].label, floor: 1 as 1 | 2 | 3, util: 0 };
  const occAll: number[] = [];
  const utilAll: number[] = [];
  for (const f of FACILITIES) {
    BLOCKS.forEach((b, i) => {
      const occ = mean(days.map((d) => d.occByBlock[f.id][i]));
      const util = (occ / DEFAULT_CAPACITY[f.id]) * 100;
      occAll.push(occ);
      utilAll.push(util);
      if (util > peak.util) peak = { block: b.label, floor: f.floor, util };
    });
  }
  return {
    passes: sum(days.map((d) => d.passes)),
    medianDuration: quantile(durations, 0.5),
    entries,
    avgOccupancy: mean(occAll), // average per facility
    avgUtil: mean(utilAll),
    peak,
  };
}

function bucketize(days: DayRecord[], weekly: boolean) {
  if (!weekly) return days.map((d) => ({ key: d.date, days: [d] }));
  const map = new Map<number, DayRecord[]>();
  for (const d of days) {
    const dt = new Date(d.date);
    const monday = new Date(dt);
    monday.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = monday.getTime();
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([key, ds]) => ({ key, days: ds }));
}

function TrendPasses({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const x = buckets.map((b) => b.key);
  const values = buckets.map((b) => sum(b.days.map((d) => d.passes)));
  const fmt = weekly ? weekLabel : dayLabel;
  return (
    <ChartCard
      title={weekly ? "Weekly passes issued" : "Daily passes issued"}
      subtitle="All destinations, school-wide"
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [
          { key: "d", label: weekly ? "Week" : "Day" },
          { key: "v", label: "Passes", align: "right" },
        ],
        rows: x.map((k, i) => ({ d: fmt(k), v: values[i] })).reverse(),
      }}
    >
      <LineChart
        x={x}
        series={[{ id: "passes", label: "Passes", color: PASS_COLOR, values }]}
        area
        height={230}
        xFormat={fmt}
        xTickCount={weekly ? 6 : 7}
        ariaLabel={`Line chart of passes issued per ${weekly ? "week" : "day"}`}
      />
    </ChartCard>
  );
}

function TrendEntries({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const x = buckets.map((b) => b.key);
  const series: Series[] = FACILITIES.map((f) => ({
    id: f.id,
    label: FLOOR_LABEL[f.floor],
    color: floorColor(f.floor),
    values: buckets.map((b) => sum(b.days.map((d) => d.entries[f.id]))),
  }));
  const fmt = weekly ? weekLabel : dayLabel;
  return (
    <ChartCard
      title={weekly ? "Weekly bathroom entries by floor" : "Daily bathroom entries by floor"}
      subtitle="Anonymous entrance counts"
      action={<SourceBadge kind="facility" />}
      legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} shape="line" />)}
      table={{
        columns: [{ key: "d", label: weekly ? "Week" : "Day" }, ...series.map((s) => ({ key: s.id, label: s.label, align: "right" as const }))],
        rows: x.map((k, i) => ({ d: fmt(k), ...Object.fromEntries(series.map((s) => [s.id, s.values[i]])) })).reverse(),
      }}
      footnote="The second floor's rise over the last three weeks is the pattern behind its current above-normal insight."
    >
      <LineChart x={x} series={series} height={230} xFormat={fmt} xTickCount={weekly ? 6 : 7} endLabels ariaLabel="Line chart of bathroom entries by floor over time" />
    </ChartCard>
  );
}

function UsageByFloor({ days }: { days: DayRecord[] }) {
  const rows = FACILITIES.map((f) => {
    const entries = sum(days.map((d) => d.entries[f.id]));
    const occ = mean(days.flatMap((d) => d.occByBlock[f.id]));
    return { f, entries, occ, util: (occ / DEFAULT_CAPACITY[f.id]) * 100, perDay: entries / days.length };
  });
  const max = Math.max(...rows.map((r) => r.entries));
  const total = sum(rows.map((r) => r.entries));
  return (
    <ChartCard
      title="Bathroom usage by floor"
      subtitle="Total anonymous entries in the selected range"
      action={<SourceBadge kind="facility" />}
      table={{
        columns: [
          { key: "f", label: "Facility" },
          { key: "e", label: "Entries", align: "right" },
          { key: "d", label: "Per day", align: "right" },
          { key: "o", label: "Avg occupancy", align: "right" },
          { key: "u", label: "Avg utilization", align: "right" },
        ],
        rows: rows.map((r) => ({
          f: r.f.name,
          e: r.entries.toLocaleString(),
          d: Math.round(r.perDay),
          o: r.occ.toFixed(1),
          u: `${r.util.toFixed(0)}%`,
        })),
      }}
    >
      <ul className="space-y-5 pt-1">
        {rows.map((r) => (
          <li key={r.f.id}>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
              <span className="flex items-center gap-2 whitespace-nowrap font-medium text-ink">
                <FloorDot floor={r.f.floor} />
                {r.f.name}
              </span>
              <span className="text-xs text-ink-3">
                {Math.round((r.entries / total) * 100)}% of entries · avg {r.occ.toFixed(1)} inside ({r.util.toFixed(0)}%)
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-6 flex-1">
                <div
                  className="h-full rounded-r-[4px]"
                  style={{ width: `${(r.entries / max) * 100}%`, background: floorColor(r.f.floor), maxWidth: "100%" }}
                  role="img"
                  aria-label={`${r.f.name}: ${r.entries} entries`}
                />
              </div>
              <span className="tabular w-16 text-right text-sm font-semibold text-ink">{r.entries.toLocaleString()}</span>
            </div>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

function PeakHeatmap({ days }: { days: DayRecord[] }) {
  const values = FACILITIES.map((f) => BLOCKS.map((_, i) => (mean(days.map((d) => d.occByBlock[f.id][i])) / DEFAULT_CAPACITY[f.id]) * 100));
  return (
    <ChartCard
      title="Peak congestion periods"
      subtitle="Average capacity utilization by class period and floor"
      action={<SourceBadge kind="facility" />}
      table={{
        columns: [{ key: "f", label: "Facility" }, ...BLOCKS.map((b) => ({ key: b.id, label: b.short, align: "right" as const }))],
        rows: FACILITIES.map((f, i) => ({ f: f.name, ...Object.fromEntries(BLOCKS.map((b, j) => [b.id, `${values[i][j].toFixed(0)}%`])) })),
      }}
      footnote="Darker cells are busier. Lunch and the end of each period drive the peaks."
    >
      <Heatmap
        rows={FACILITIES.map((f) => ({ id: f.id, label: FLOOR_LABEL[f.floor], short: `${f.floor}F` }))}
        cols={BLOCKS.map((b) => b.short)}
        values={values}
        format={(v) => `${Math.round(v)}%`}
        compactFormat={(v) => `${Math.round(v)}`}
        ariaLabel="Heatmap of average bathroom utilization by floor and class period"
        legendLabel="Utilization"
      />
    </ChartCard>
  );
}

function PassesByPeriod({ days }: { days: DayRecord[] }) {
  const values = BLOCKS.map((_, i) => mean(days.map((d) => d.passesByBlock[i])));
  return (
    <ChartCard
      title="Activity by class period"
      subtitle="Average passes issued per day in each period"
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [
          { key: "p", label: "Period" },
          { key: "v", label: "Avg passes per day", align: "right" },
        ],
        rows: BLOCKS.map((b, i) => ({ p: b.label, v: values[i].toFixed(1) })),
      }}
      footnote="Lunch is low because students are not in class and need no pass."
    >
      <ColumnChart
        categories={BLOCKS.map((b) => b.short)}
        series={[{ id: "passes", label: "Passes per day", color: PASS_COLOR, values: values.map((v) => Math.round(v * 10) / 10) }]}
        height={230}
        yFormat={(v) => String(Math.round(v * 10) / 10)}
        ariaLabel="Column chart of average passes per day by class period"
      />
    </ChartCard>
  );
}

function OccupancyThroughDay({ days }: { days: DayRecord[] }) {
  const series: Series[] = FACILITIES.map((f) => ({
    id: f.id,
    label: FLOOR_LABEL[f.floor],
    color: floorColor(f.floor),
    values: SLOT_STARTS.map((_, i) => Math.round(mean(days.map((d) => d.occBySlot[f.id][i])) * 10) / 10),
  }));
  return (
    <ChartCard
      title="Average occupancy through the school day"
      subtitle="Estimated people inside, 10-minute intervals"
      action={<SourceBadge kind="facility" />}
      legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} shape="line" />)}
      table={{
        columns: [{ key: "t", label: "Time" }, ...series.map((s) => ({ key: s.id, label: s.label, align: "right" as const }))],
        rows: SLOT_STARTS.map((m, i) => ({ t: minuteLabel(m), ...Object.fromEntries(series.map((s) => [s.id, (s.values[i] ?? 0).toFixed(1)])) })),
      }}
    >
      <LineChart
        x={SLOT_STARTS}
        series={series}
        height={230}
        xFormat={minuteLabel}
        yFormat={(v) => v.toFixed(v < 10 && v % 1 ? 1 : 0)}
        ariaLabel="Line chart of average estimated bathroom occupancy through the school day by floor"
      />
    </ChartCard>
  );
}

const BINS: { label: string; lo: number; hi: number }[] = [
  { label: "0–2", lo: 0, hi: 2 },
  { label: "2–4", lo: 2, hi: 4 },
  { label: "4–6", lo: 4, hi: 6 },
  { label: "6–8", lo: 6, hi: 8 },
  { label: "8–10", lo: 8, hi: 10 },
  { label: "10–15", lo: 10, hi: 15 },
  { label: "15–20", lo: 15, hi: 20 },
  { label: "20–30", lo: 20, hi: 30 },
  { label: "30+", lo: 30, hi: Infinity },
];

function DurationStats({ days }: { days: DayRecord[] }) {
  const [kind, setKind] = useState<"all" | DestinationKind>("all");
  const samples = days.flatMap((d) => d.durations).filter((s) => kind === "all" || s.kind === kind);
  const counts = BINS.map((b) => samples.filter((s) => s.minutes >= b.lo && s.minutes < b.hi).length);
  const byKind = KINDS.map((k) => {
    const xs = days.flatMap((d) => d.durations).filter((s) => s.kind === k).map((s) => s.minutes).sort((a, b) => a - b);
    return {
      k,
      n: xs.length,
      median: quantile(xs, 0.5),
      avg: mean(xs),
      p90: quantile(xs, 0.9),
      over: xs.length ? (xs.filter((x) => x > KIND_LIMIT[k]).length / xs.length) * 100 : 0,
    };
  });
  return (
    <ChartCard
      title="Pass duration statistics"
      subtitle="How long passes last, from approval to return (minutes)"
      action={
        <Segmented<"all" | DestinationKind>
          size="sm"
          label="Destination type"
          value={kind}
          onChange={setKind}
          options={[{ value: "all", label: "All" }, ...KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))]}
        />
      }
      table={{
        columns: [
          { key: "b", label: "Duration (min)" },
          { key: "c", label: "Passes", align: "right" },
        ],
        rows: BINS.map((b, i) => ({ b: b.label, c: counts[i].toLocaleString() })),
      }}
    >
      <ColumnChart
        categories={BINS.map((b) => b.label)}
        series={[{ id: "count", label: "Passes", color: PASS_COLOR, values: counts }]}
        height={200}
        yFormat={(v) => formatNumber(v)}
        ariaLabel="Histogram of pass durations"
      />
      <div className="mt-4 overflow-x-auto rounded-xl border border-line scroll-thin">
        <table className="w-full min-w-[480px] text-[13px]">
          <thead className="bg-canvas text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-semibold">Destination</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Passes</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Median</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Average</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">90th pct.</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Over limit</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {byKind.map((r) => (
              <tr key={r.k} className="border-t border-line">
                <td className="px-3 py-2 font-medium text-ink">
                  {KIND_LABEL[r.k]} <span className="text-xs font-normal text-ink-3">({KIND_LIMIT[r.k]} min limit)</span>
                </td>
                <td className="px-3 py-2 text-right text-ink">{r.n.toLocaleString()}</td>
                <td className="px-3 py-2 text-right text-ink">{r.median.toFixed(1)} min</td>
                <td className="px-3 py-2 text-right text-ink">{r.avg.toFixed(1)} min</td>
                <td className="px-3 py-2 text-right text-ink">{r.p90.toFixed(1)} min</td>
                <td className={cx("px-3 py-2 text-right font-semibold", r.over > 10 ? "text-crit-ink" : "text-ink")}>{r.over.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ChartCard>
  );
}

function RequestOutcomes({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const fmt = weekly ? weekLabel : dayLabel;
  const keys = ["approved", "denied", "expired"] as const;
  const series: Series[] = keys.map((k) => ({
    id: k,
    label: k[0].toUpperCase() + k.slice(1),
    color: OUTCOME_COLORS[k],
    values: buckets.map((b) => sum(b.days.map((d) => d.outcomes[k]))),
  }));
  const totals = buckets.map((b) => sum(b.days.map((d) => d.outcomes.approved + d.outcomes.denied + d.outcomes.expired)));
  return (
    <ChartCard
      title="Request outcomes"
      subtitle={`Approved, denied and expired requests per ${weekly ? "week" : "day"}`}
      action={<SourceBadge kind="pass" />}
      legend={series.map((x) => <LegendItem key={x.id} color={x.color} label={x.label} />)}
      table={{
        columns: [{ key: "d", label: weekly ? "Week" : "Day" }, ...series.map((x) => ({ key: x.id, label: x.label, align: "right" as const })), { key: "r", label: "Approval rate", align: "right" }],
        rows: buckets
          .map((b, i) => ({ d: fmt(b.key), ...Object.fromEntries(series.map((x) => [x.id, x.values[i]])), r: `${(((series[0].values[i] ?? 0) / Math.max(1, totals[i])) * 100).toFixed(1)}%` }))
          .reverse(),
      }}
      footnote="Cancelled requests are excluded. Expired means no one answered within the request window."
    >
      <ColumnChart categories={buckets.map((b) => fmt(b.key))} series={series} height={230} labelMax={false} yFormat={(v) => formatNumber(v)} ariaLabel="Grouped column chart of request outcomes" />
    </ChartCard>
  );
}

function ApprovalWait({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const fmt = weekly ? weekLabel : dayLabel;
  const values = buckets.map((b) => Math.round(mean(b.days.map((d) => d.waitMeanSec))));
  return (
    <ChartCard
      title="Average approval wait"
      subtitle="Seconds from request to a teacher's decision"
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [
          { key: "d", label: weekly ? "Week" : "Day" },
          { key: "v", label: "Seconds", align: "right" },
        ],
        rows: buckets.map((b, i) => ({ d: fmt(b.key), v: values[i] })).reverse(),
      }}
      footnote="Automatic and urgent passes start immediately and are not included."
    >
      <LineChart x={buckets.map((b) => b.key)} series={[{ id: "wait", label: "Seconds", color: PASS_COLOR, values }]} height={230} xFormat={fmt} xTickCount={weekly ? 6 : 7} yFormat={(v) => `${Math.round(v)}s`} ariaLabel="Line chart of average approval wait in seconds" />
    </ChartCard>
  );
}

function DestinationMix({ days }: { days: DayRecord[] }) {
  const totals = KINDS.map((k) => sum(days.map((d) => d.passesByKind[k])));
  const all = sum(totals);
  return (
    <ChartCard
      title="Most and least used destinations"
      subtitle="Passes issued by destination type in the selected range"
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [
          { key: "k", label: "Destination" },
          { key: "n", label: "Passes", align: "right" },
          { key: "d", label: "Per day", align: "right" },
          { key: "s", label: "Share", align: "right" },
        ],
        rows: KINDS.map((k, i) => ({ k: KIND_LABEL[k], n: totals[i].toLocaleString(), d: (totals[i] / days.length).toFixed(1), s: `${((totals[i] / Math.max(1, all)) * 100).toFixed(1)}%` })),
      }}
    >
      <ColumnChart categories={KINDS.map((k) => KIND_LABEL[k])} series={[{ id: "n", label: "Passes", color: PASS_COLOR, values: totals }]} height={230} yFormat={(v) => formatNumber(v)} ariaLabel="Column chart of passes by destination type" />
    </ChartCard>
  );
}

function OverLimitTrend({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const fmt = weekly ? weekLabel : dayLabel;
  const pctOf = (b: { days: DayRecord[] }, key: "overdue" | "unresolved") => {
    const n = sum(b.days.map((d) => d.passes));
    return n ? Math.round((sum(b.days.map((d) => d[key])) / n) * 1000) / 10 : 0;
  };
  const series: Series[] = [
    { id: "overdue", label: "Past the time limit", color: PASS_COLOR, values: buckets.map((b) => pctOf(b, "overdue")) },
    { id: "unresolved", label: "Past the unresolved threshold", color: "#6f86b3", values: buckets.map((b) => pctOf(b, "unresolved")) },
  ];
  return (
    <ChartCard
      title="Passes that ran past their time limit"
      subtitle="Share of passes, from pass duration records"
      action={<SourceBadge kind="pass" />}
      legend={
        <>
          <LegendItem color={PASS_COLOR} label="Past the time limit" shape="line" />
          <LegendItem color="#6f86b3" label="Past the unresolved threshold" shape="dash" />
        </>
      }
      table={{
        columns: [
          { key: "d", label: weekly ? "Week" : "Day" },
          { key: "o", label: "Past limit", align: "right" },
          { key: "u", label: "Past unresolved threshold", align: "right" },
        ],
        rows: buckets.map((b, i) => ({ d: fmt(b.key), o: `${series[0].values[i]}%`, u: `${series[1].values[i]}%` })).reverse(),
      }}
      footnote="A pass running long is a prompt to check in. It does not establish location or misconduct."
    >
      <LineChart x={buckets.map((b) => b.key)} series={series} dashedSeries={["unresolved"]} height={230} xFormat={fmt} xTickCount={weekly ? 6 : 7} yFormat={(v) => `${v}%`} ariaLabel="Line chart of the share of passes past their time limit" />
    </ChartCard>
  );
}

function EstimateAdjustments({ days, weekly }: { days: DayRecord[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const fmt = weekly ? weekLabel : dayLabel;
  const series: Series[] = FACILITIES.map((f) => ({ id: f.id, label: FLOOR_LABEL[f.floor], color: floorColor(f.floor), values: buckets.map((b) => sum(b.days.map((d) => d.adjustments[f.id]))) }));
  return (
    <ChartCard
      title="Occupancy estimate adjustments"
      subtitle="Times each anonymous counter had to be reconciled"
      action={<SourceBadge kind="facility" />}
      legend={series.map((x) => <LegendItem key={x.id} color={x.color} label={x.label} shape="line" />)}
      table={{
        columns: [{ key: "d", label: weekly ? "Week" : "Day" }, ...series.map((x) => ({ key: x.id, label: x.label, align: "right" as const }))],
        rows: buckets.map((b, i) => ({ d: fmt(b.key), ...Object.fromEntries(series.map((x) => [x.id, x.values[i]])) })).reverse(),
      }}
      footnote="The third-floor counter misses more crossings in this simulation, so its estimate needs reconciling more often."
    >
      <LineChart x={buckets.map((b) => b.key)} series={series} height={230} xFormat={fmt} xTickCount={weekly ? 6 : 7} endLabels ariaLabel="Line chart of occupancy estimate adjustments by floor" />
    </ChartCard>
  );
}
