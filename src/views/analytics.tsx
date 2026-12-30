"use client";

import { ArrowDownRight, ArrowUpRight, Cctv, ClipboardList, DoorOpen, Flame, Timer } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { ChartCard, ColumnChart, CsvExportContext, Heatmap, LegendItem, LineChart, type Series } from "@/components/charts";
import { useToast } from "@/components/overlay";
import { Badge, Card, EmptyState, PageHeader, Segmented, cx } from "@/components/ui";
import { usePassReport } from "@/components/pass-report";
import { BLOCKS, historyBefore, quantile, type DayRecord, type ReportDay } from "@/lib/analytics";
import { formatNumber } from "@/lib/format";
import { BATHROOM_IDS, DEFAULT_CAPACITY, getDestination, getFacility } from "@/lib/school";
import type { BellPeriod, DestinationKind } from "@/lib/types";
import { useDemo, useNow, useSession } from "@/state/demo";

type Range = "week" | "month" | "quarter";
const RANGE_DAYS: Record<Range, number> = { week: 5, month: 20, quarter: 60 };
const RANGE_LABEL: Record<Range, string> = { week: "Last 5 school days", month: "Last 4 weeks", quarter: "Last 12 weeks" };
const PASS_COLOR = "#1a3366"; // pass records are navy; floors keep their own hues
const KINDS: DestinationKind[] = ["bathroom", "library", "nurse", "office", "counseling"];
const KIND_LABEL: Record<DestinationKind, string> = { bathroom: "Bathrooms", library: "Library", nurse: "Nurse", office: "Main office", counseling: "Counseling" };

const dayLabel = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "UTC", month: "numeric", day: "numeric" });
const weekLabel = (ms: number) => `Wk of ${dayLabel(ms)}`;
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
  const exportCtx = useMemo(() => ({ enabled: true, prefix: "halltempo-analytics", notify: (m: string) => toast(m, "info") }), [toast]);
  return (
    <CsvExportContext.Provider value={exportCtx}>
      <AnalyticsBody />
    </CsvExportContext.Provider>
  );
}

/** The class periods that charts have a column for. */
const Periods = createContext<BellPeriod[]>(BLOCKS);
const usePeriods = () => useContext(Periods);

function AnalyticsBody() {
  const [range, setRange] = useState<Range>("month");
  const n = RANGE_DAYS[range];
  const demo = useSession().demo;
  const now = useNow();
  const midnight = Math.floor(now / 86_400_000) * 86_400_000;
  const made = useMemo(() => (demo ? historyBefore(new Date(midnight), 120) : null), [demo, midnight]);
  const real = usePassReport(demo ? 0 : 2 * n);
  const all: ReportDay[] | undefined = made ?? real.report?.days;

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
        {all && all.length > 0 && <RangeNote range={range} days={all} demo={demo} />}
      </div>
      {all && all.length > 0 ? (
        <Periods.Provider value={real.report?.blocks ?? BLOCKS}>
          <Charts cur={all.slice(-n)} prev={all.slice(-2 * n, -n)} weekly={range === "quarter"} busy={made?.slice(-n)} />
        </Periods.Provider>
      ) : (
        <Card>
          {all ? (
            <EmptyState icon={ClipboardList} title="No finished school day yet" body="Reports count your school's own passes. The first numbers appear here the day after the first passes." />
          ) : real.error ? (
            <EmptyState icon={ClipboardList} title="Reports could not be loaded" body={real.error} />
          ) : (
            <p role="status" className="py-10 text-center text-sm text-ink-3">Counting passes…</p>
          )}
        </Card>
      )}
    </>
  );
}

function RangeNote({ range, days, demo }: { range: Range; days: ReportDay[]; demo: boolean }) {
  const n = RANGE_DAYS[range];
  const last = new Date(days[days.length - 1].date).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
  const before = Math.max(0, days.length - n);
  return (
    <span className="text-[13px] text-ink-3">
      {days.length >= n ? RANGE_LABEL[range] : `${days.length} school ${days.length === 1 ? "day" : "days"} so far`} through {last}
      {before > 0 && ` · compared with the ${Math.min(n, before)} school days before`}
      {demo && " · fictional demo data"}
    </span>
  );
}

/** `busy` is the anonymous busyness history, which only demo schools have. */
function Charts({ cur, prev, weekly, busy }: { cur: ReportDay[]; prev: ReportDay[]; weekly: boolean; busy?: DayRecord[] }) {
  const stats = useMemo(() => computeStats(cur), [cur]);
  const prevStats = useMemo(() => computeStats(prev), [prev]);
  const hours = useDemo().state.settings.privacy.anonymousEventRetentionHours;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi
          kind="pass"
          icon={DoorOpen}
          label="Passes issued"
          value={formatNumber(stats.passes)}
          sub={
            <>
              {prevStats.passes > 0 && (
                <>
                  <Delta cur={stats.passes / cur.length} prev={prevStats.passes / prev.length} /> vs previous ·{" "}
                </>
              )}
              {Math.round(stats.passes / cur.length)} per day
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
              {prevStats.medianDuration > 0 && (
                <>
                  <Delta cur={stats.medianDuration} prev={prevStats.medianDuration} /> ·{" "}
                </>
              )}
              approval to return
            </>
          }
        />
        <Kpi kind="pass" icon={Flame} label="Busiest bathroom" value={stats.busiest.perDay ? stats.busiest.name : "None yet"} sub={`${stats.busiest.perDay.toFixed(1)} bathroom passes per day`} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <TrendPasses days={cur} weekly={weekly} />
        <PassesByPeriod days={cur} />
      </div>

      <div className="mt-6">
        <BathroomPassHeatmap days={cur} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <DestinationMix days={cur} />
        <OverLimitTrend days={cur} weekly={weekly} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {busy ? (
          <PeakHeatmap days={busy} />
        ) : (
          <Card title="Bathroom busyness over time">
            <p className="text-sm text-ink-2">Not shown. Anonymous doorway counts are deleted after {hours} {hours === 1 ? "hour" : "hours"} (Settings, Privacy), so HallTempo has no history of how full bathrooms were. Pass numbers above are kept as long as your school keeps pass records.</p>
          </Card>
        )}
        <Card title="How to read these numbers">
          <ul className="space-y-2 text-[13px] text-ink-2">
            <li>• Pass counts and durations come from digital pass records.</li>
            <li>• Bathroom busyness comes from anonymous entrance counts. It never identifies anyone and is never matched to a pass.</li>
            <li>• “Past the time limit” is a pass-record measure. It does not show where a student was or that anything was wrong.</li>
            <li>• A long pass does not mean a long bathroom visit, and a busy bathroom does not mean any particular student was in it.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}

function computeStats(days: ReportDay[]) {
  const durations = days.flatMap((d) => d.durations.map((x) => x.minutes)).sort((a, b) => a - b);
  const perBath = BATHROOM_IDS.map((id) => ({ id, total: sum(days.flatMap((d) => d.passesByDest[id] ?? [])) })).sort((a, b) => b.total - a.total);
  return {
    passes: sum(days.map((d) => d.passes)),
    medianDuration: quantile(durations, 0.5),
    busiest: { name: getDestination(perBath[0].id).shortName, perDay: perBath[0].total / Math.max(1, days.length) },
  };
}

/** Bathroom passes by bathroom and class period, from pass records. */
function BathroomPassHeatmap({ days }: { days: ReportDay[] }) {
  const periods = usePeriods();
  const values = BATHROOM_IDS.map((id) => periods.map((_, i) => mean(days.map((d) => d.passesByDest[id]?.[i] ?? 0))));
  return (
    <ChartCard
      title="Bathroom passes by bathroom and period"
      subtitle="Average passes per day"
      action={<SourceBadge kind="pass" />}
      table={{
        columns: [{ key: "f", label: "Bathroom" }, ...periods.map((b) => ({ key: b.id, label: b.short, align: "right" as const }))],
        rows: BATHROOM_IDS.map((id, i) => ({ f: getDestination(id).name, ...Object.fromEntries(periods.map((b, j) => [b.id, values[i][j].toFixed(1)])) })),
      }}
      footnote="Darker cells mean more passes. HallTempo raises a notification when a period runs well above its usual rate."
    >
      <Heatmap
        rows={BATHROOM_IDS.map((id) => ({ id, label: getDestination(id).shortName, short: getDestination(id).shortName.replace(" bathroom", "") }))}
        cols={periods.map((b) => b.short)}
        values={values}
        format={(v) => v.toFixed(1)}
        compactFormat={(v) => v.toFixed(v < 10 ? 1 : 0)}
        ariaLabel="Heatmap of average bathroom passes per day by bathroom and class period"
        legendLabel="Passes per day"
      />
    </ChartCard>
  );
}

function bucketize(days: ReportDay[], weekly: boolean) {
  if (!weekly) return days.map((d) => ({ key: d.date, days: [d] }));
  const map = new Map<number, ReportDay[]>();
  for (const d of days) {
    const dt = new Date(d.date);
    const monday = new Date(dt);
    monday.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    const k = monday.getTime();
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([key, ds]) => ({ key, days: ds }));
}

function TrendPasses({ days, weekly }: { days: ReportDay[]; weekly: boolean }) {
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

function PeakHeatmap({ days }: { days: DayRecord[] }) {
  const periods = usePeriods();
  const rooms = BATHROOM_IDS.map(getFacility); // boys', girls', all-gender
  const values = rooms.map((f) => periods.map((_, i) => (mean(days.map((d) => d.occByBlock[f.id][i])) / DEFAULT_CAPACITY[f.id]) * 100));
  return (
    <ChartCard
      title="Peak congestion periods"
      subtitle="Average estimated occupancy as a share of capacity, from anonymous counts"
      action={<SourceBadge kind="facility" />}
      table={{
        columns: [{ key: "f", label: "Facility" }, ...periods.map((b) => ({ key: b.id, label: b.short, align: "right" as const }))],
        rows: rooms.map((f, i) => ({ f: f.name, ...Object.fromEntries(periods.map((b, j) => [b.id, `${values[i][j].toFixed(0)}%`])) })),
      }}
      footnote="Darker cells are busier. Lunch and the end of each period drive the peaks."
    >
      <Heatmap
        rows={rooms.map((f) => ({ id: f.id, label: getDestination(f.id).shortName, short: getDestination(f.id).shortName }))}
        cols={periods.map((b) => b.short)}
        values={values}
        format={(v) => `${Math.round(v)}%`}
        compactFormat={(v) => `${Math.round(v)}`}
        ariaLabel="Heatmap of average bathroom utilization by bathroom and class period"
        legendLabel="Utilization"
      />
    </ChartCard>
  );
}

function PassesByPeriod({ days }: { days: ReportDay[] }) {
  const periods = usePeriods();
  const values = periods.map((_, i) => mean(days.map((d) => d.passesByBlock[i])));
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
        rows: periods.map((b, i) => ({ p: b.label, v: values[i].toFixed(1) })),
      }}
      footnote="Lunch is low because students are not in class and need no pass."
    >
      <ColumnChart
        categories={periods.map((b) => b.short)}
        series={[{ id: "passes", label: "Passes per day", color: PASS_COLOR, values: values.map((v) => Math.round(v * 10) / 10) }]}
        height={230}
        yFormat={(v) => String(Math.round(v * 10) / 10)}
        ariaLabel="Column chart of average passes per day by class period"
      />
    </ChartCard>
  );
}

function DestinationMix({ days }: { days: ReportDay[] }) {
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

function OverLimitTrend({ days, weekly }: { days: ReportDay[]; weekly: boolean }) {
  const buckets = bucketize(days, weekly);
  const fmt = weekly ? weekLabel : dayLabel;
  const pctOf = (b: { days: ReportDay[] }, key: "overdue" | "unresolved") => {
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
