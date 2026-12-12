"use client";

import { ArrowDownLeft, ArrowUpRight, Cctv, EyeOff, Pause, Play, ScanLine, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { ChartCard, ColumnChart, LegendItem, LineChart, type Series } from "@/components/charts";
import { InsightCard, PrivacySafeguards, SimulationBanner, floorColor, useInsights } from "@/components/facility";
import { Badge, Button, Card, FloorDot, LevelBadge, Meter, PageHeader, Segmented, cx } from "@/components/ui";
import { exitsInWindow, entriesInWindow } from "@/lib/facility";
import { formatClock } from "@/lib/format";
import { hashString } from "@/lib/random";
import { FACILITIES, FACILITY_IDS, getFacility } from "@/lib/school";
import type { CameraEvent, FacilityId } from "@/lib/types";
import { useDemo, useFacilities, useNow, type FacilityView } from "@/state/demo";

const MIN = 60_000;

export function BathroomIntelligenceView() {
  const { state, actions } = useDemo();
  const insights = useInsights();
  const running = state.settings.cameraFeedRunning;

  return (
    <>
      <PageHeader
        title="Bathroom Intelligence"
        description="Anonymous entrance-zone analytics for each monitored bathroom: entry and exit counts, estimated occupancy, trends and congestion. No faces, identities or interiors."
        actions={
          <Button
            variant={running ? "secondary" : "primary"}
            icon={running ? Pause : Play}
            onClick={() => actions.updateSettings({ cameraFeedRunning: !running })}
          >
            {running ? "Pause simulated feed" : "Resume simulated feed"}
          </Button>
        }
      />

      <SimulationBanner />

      <section className="mt-6" aria-labelledby="insights-h">
        <h2 id="insights-h" className="mb-3 font-display text-lg font-semibold text-ink">
          Insights
        </h2>
        <div className={cx("grid gap-3", insights.length > 1 && "lg:grid-cols-2")}>
          {insights.map((i) => (
            <InsightCard key={i.id} insight={i} />
          ))}
        </div>
      </section>

      <section className="mt-8" aria-labelledby="cameras-h">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="cameras-h" className="font-display text-lg font-semibold text-ink">
              Entrance monitors
            </h2>
            <p className="text-[13px] text-ink-3">
              Schematic hallway views. Dots are anonymous line crossings, drawn for illustration; there is no video.
            </p>
          </div>
          {!running && <Badge tone="warn" icon={Pause}>Feed paused</Badge>}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {FACILITY_IDS.map((id) => (
            <CameraPanel key={id} id={id} />
          ))}
        </div>
      </section>

      <div className="mt-8 grid gap-6 xl:grid-cols-2">
        <UtilizationTrend />
        <EntriesByInterval />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <EventLog />
        <div className="space-y-6">
          <Card title="Privacy safeguards" icon={ShieldCheck}>
            <PrivacySafeguards />
          </Card>
          <Card title="How the estimate works" icon={ScanLine}>
            <ol className="list-decimal space-y-2 pl-4 text-[13px] text-ink-2">
              <li>A hallway sensor watches only the entrance zone and a virtual count line at the doorway.</li>
              <li>Each crossing becomes an anonymous ENTRY or EXIT event with a timestamp. Nothing else is kept.</li>
              <li>Estimated occupancy = entries − exits, compared with each facility&apos;s configured capacity.</li>
              <li>Insights compare recent volume with the typical pattern for the same time of day.</li>
            </ol>
            <p className="mt-3 text-xs text-ink-3">
              Occupancy is a physical estimate for a facility. It is separate from pass duration, which is a digital record of when a pass
              started and ended.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Camera schematic panel                                              */
/* ------------------------------------------------------------------ */

function CameraPanel({ id }: { id: FacilityId }) {
  const f = useFacilities()[id];
  const { state } = useDemo();
  const now = useNow();
  const meta = getFacility(id);
  const from15 = now - 15 * MIN;
  const e15 = entriesInWindow(f.history, from15 - (from15 % MIN));
  const x15 = exitsInWindow(f.history, from15 - (from15 % MIN));
  const pctVsTypical = Math.round((f.volumeRatio - 1) * 100);

  return (
    <section className={cx("min-w-0 overflow-hidden rounded-2xl border bg-white", f.level === "congested" ? "border-crit/45" : f.level === "busy" ? "border-warn/60" : "border-line")}>
      <header className="flex items-start justify-between gap-2 px-4 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FloorDot floor={meta.floor} />
            <h3 className="truncate text-sm font-semibold text-ink">{meta.name}</h3>
          </div>
          <p className="mt-0.5 truncate text-xs text-ink-3">
            {meta.cameraId} · {meta.cameraLocation}
          </p>
        </div>
        <LevelBadge level={f.level} />
      </header>

      <div className="px-4 pt-3">
        <Schematic facility={f} running={state.settings.cameraFeedRunning} />
      </div>

      <div className="grid grid-cols-3 gap-2 px-4 pt-4 text-center">
        <div className="rounded-lg bg-canvas px-1 py-2">
          <div className="font-display text-xl font-bold leading-none text-ink">
            {f.occupancy}
            <span className="text-sm font-semibold text-ink-3">/{f.capacity}</span>
          </div>
          <div className="mt-1 text-[11px] text-ink-3">Est. occupancy</div>
        </div>
        <div className="rounded-lg bg-canvas px-1 py-2">
          <div className="tabular font-display text-xl font-bold leading-none text-ink">{e15}</div>
          <div className="mt-1 text-[11px] text-ink-3">Entries · 15 min</div>
        </div>
        <div className="rounded-lg bg-canvas px-1 py-2">
          <div className="tabular font-display text-xl font-bold leading-none text-ink">{x15}</div>
          <div className="mt-1 text-[11px] text-ink-3">Exits · 15 min</div>
        </div>
      </div>

      <div className="px-4 pt-4">
        <Meter
          value={f.utilization}
          level={f.level}
          busyPct={state.settings.busyThresholdPct}
          congestedPct={state.settings.congestedThresholdPct}
          label={`${meta.name} capacity utilization`}
        />
        <div className="mt-2 flex items-center justify-between text-xs text-ink-3">
          <span className="tabular">{Math.round(f.utilization)}% of capacity</span>
          <span className="tabular">
            Volume vs typical:{" "}
            <span className={cx("font-semibold", pctVsTypical >= 20 ? "text-crit-ink" : "text-ink")}>
              {pctVsTypical >= 0 ? "+" : ""}
              {pctVsTypical}%
            </span>
          </span>
        </div>
      </div>

      <ul className="mt-4 divide-y divide-line border-t border-line" aria-label={`${meta.name} latest events`}>
        {f.events.slice(0, 4).map((e) => (
          <EventRow key={e.id} e={e} compact />
        ))}
      </ul>
    </section>
  );
}

function EventRow({ e, compact }: { e: CameraEvent; compact?: boolean }) {
  const entry = e.direction === "entry";
  return (
    <li className={cx("flex items-center gap-3 px-4", compact ? "py-2" : "py-2.5")}>
      <span className={cx("grid size-6 shrink-0 place-items-center rounded-md", entry ? "bg-brand-50 text-brand-700" : "bg-canvas text-ink-2")}>
        {entry ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownLeft className="size-3.5" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-ink">Anonymous {entry ? "entry" : "exit"}</span>
      <span className="tabular text-xs text-ink-3">{formatClock(e.at, true)}</span>
      <span className="tabular w-14 text-right text-xs font-semibold text-ink">→ {e.occupancyAfter}</span>
    </li>
  );
}

/**
 * Top-down schematic of the hallway outside a restroom entrance. The doorway
 * is drawn as an opaque threshold: the interior is never shown or simulated.
 */
function Schematic({ facility, running }: { facility: FacilityView; running: boolean }) {
  const now = useNow();
  const meta = getFacility(facility.id);
  const recent = facility.events.filter((e) => e.at >= now - 3200).slice(0, 8);
  const last = facility.events[0];
  const gid = `grid-${facility.id}`;
  const v = (name: string, value: string) => ({ [name]: value }) as Record<string, string>;

  return (
    <div className="overflow-hidden rounded-xl bg-[#0b1730]">
      <svg
        viewBox="0 0 320 176"
        className="block h-auto w-full"
        role="img"
        aria-label={`Schematic of the hallway outside the ${meta.name.toLowerCase()} entrance with an anonymous count line at the doorway`}
      >
        <defs>
          <pattern id={gid} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M16 0H0V16" fill="none" stroke="#ffffff" strokeOpacity="0.05" />
          </pattern>
        </defs>
        {/* wall and corridor */}
        <rect x="0" y="0" width="320" height="84" fill="#0f1f42" />
        <rect x="0" y="84" width="320" height="92" fill="#13284f" />
        <rect x="0" y="0" width="320" height="176" fill={`url(#${gid})`} />
        <line x1="0" y1="84" x2="320" y2="84" stroke="#2b4a86" strokeWidth="2" />
        {/* camera field of view (hallway only) */}
        <polygon points="30,30 120,176 316,176 316,96" fill="#3b7cf0" fillOpacity="0.08" />
        {/* doorway: opaque threshold, interior never monitored */}
        <text x="214" y="19" textAnchor="middle" fill="#c6d2e6" fontSize="10" fontWeight="600">
          Restroom entrance
        </text>
        <rect x="172" y="26" width="84" height="58" rx="4" fill="#040913" stroke="#2b4a86" />
        <EyeOff x={207} y={36} width={14} height={14} color="#7f95c0" />
        <text x="214" y="63" textAnchor="middle" fill="#9fb1d1" fontSize="8.5" fontWeight="600">
          Interior not
        </text>
        <text x="214" y="74" textAnchor="middle" fill="#9fb1d1" fontSize="8.5" fontWeight="600">
          monitored
        </text>
        {/* count line */}
        <line x1="166" y1="90" x2="262" y2="90" stroke="#3b7cf0" strokeWidth="2.5" strokeDasharray="6 4" />
        {last && running && (
          <line key={last.id} className="cam-flash" x1="166" y1="90" x2="262" y2="90" stroke="#bcd3fd" strokeWidth="6" strokeLinecap="round" />
        )}
        <text x="268" y="93.5" fill="#bcd3fd" fontSize="9" fontWeight="600">
          Count line
        </text>
        {/* entrance zone */}
        <path d="M156 102v-8h10M272 102v-8h-10M156 138v8h10M272 138v8h-10" stroke="#9fc0ff" strokeOpacity="0.75" strokeWidth="1.5" fill="none" />
        <text x="214" y="162" textAnchor="middle" fill="#9fc0ff" fontSize="9" fontWeight="600">
          Entrance zone
        </text>
        {/* camera */}
        <g transform="translate(12 12)">
          <rect width="26" height="18" rx="5" fill="#1f63e0" />
          <Cctv x={5} y={3} width={16} height={12} color="#ffffff" />
        </g>
        <text x="44" y="25" fill="#e2e8f5" fontSize="10" fontWeight="700">
          {meta.cameraId}
        </text>
        {/* ambient hallway traffic: illustration only, never counted */}
        {running && (
          <>
            <circle
              r="4"
              fill="#9fb1d1"
              fillOpacity="0.4"
              className="cam-marker"
              style={{ ...v("--x0", "-10px"), ...v("--y0", "160px"), ...v("--x1", "330px"), ...v("--y1", "154px"), ...v("--dur", "9s"), animationIterationCount: "infinite", animationDelay: `${(hashString(facility.id) % 5) * 0.8}s` }}
            />
            <circle
              r="4"
              fill="#9fb1d1"
              fillOpacity="0.4"
              className="cam-marker"
              style={{ ...v("--x0", "330px"), ...v("--y0", "112px"), ...v("--x1", "-10px"), ...v("--y1", "118px"), ...v("--dur", "12s"), animationIterationCount: "infinite", animationDelay: `${(hashString(facility.id) % 7) * 0.9}s` }}
            />
          </>
        )}
        {/* anonymous count events: dot crosses the line, then disappears */}
        {recent.map((e) => {
          const seed = hashString(e.id);
          const hallX = 40 + (seed % 230);
          const hallY = 116 + (seed % 36);
          const doorX = 194 + (seed % 40);
          const entry = e.direction === "entry";
          const style = {
            ...v("--x0", `${entry ? hallX : doorX}px`),
            ...v("--y0", `${entry ? hallY : 80}px`),
            ...v("--x1", `${entry ? doorX : hallX}px`),
            ...v("--y1", `${entry ? 80 : hallY}px`),
            ...v("--dur", "1700ms"),
          };
          return <circle key={e.id} r="5" fill={entry ? "#ffffff" : "#8fb5fa"} stroke="#0b1730" strokeWidth="2" className="cam-marker" style={style} />;
        })}
      </svg>
      <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-2 text-[11px] font-semibold text-white">
        <span className="inline-flex items-center gap-1.5">
          <span className={cx("size-1.5 rounded-full", running ? "bg-good" : "bg-warn")} aria-hidden />
          {running ? "Simulated · live counts" : "Simulated · paused"}
        </span>
        <span className="text-navy-300">Aggregate only · no identities</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Charts                                                              */
/* ------------------------------------------------------------------ */

function UtilizationTrend() {
  const facilities = useFacilities();
  const { state } = useDemo();
  const WINDOW = 60;
  const SMOOTH = 5; // minutes in the rolling average
  const len = Math.min(WINDOW, ...FACILITY_IDS.map((id) => facilities[id].history.length - SMOOTH + 1));
  const ref = facilities["bath-1"].history.slice(-len);
  const x = ref.map((s) => s.t);
  const series: Series[] = FACILITIES.map((m) => {
    const f = facilities[m.id];
    const util = f.history.slice(-(len + SMOOTH - 1)).map((s) => (s.occupancy / f.capacity) * 100);
    const values = util.slice(SMOOTH - 1).map((_, i) => Math.round(util.slice(i, i + SMOOTH).reduce((a, b) => a + b, 0) / SMOOTH));
    return { id: m.id, label: m.name.replace(" bathroom", ""), color: floorColor(m.floor), values };
  });
  const table = {
    columns: [{ key: "t", label: "Time" }, ...series.map((s) => ({ key: s.id, label: `${s.label} (%)`, align: "right" as const }))],
    rows: x
      .map((t, i) => ({ t: formatClock(t), ...Object.fromEntries(series.map((s) => [s.id, `${s.values[i]}%`])) }))
      .reverse(),
  };
  return (
    <ChartCard
      title="Capacity utilization, last 60 minutes"
      subtitle="Estimated occupancy as a share of each facility's capacity, 5-minute rolling average"
      legend={
        <>
          {series.map((s) => (
            <LegendItem key={s.id} color={s.color} label={s.label} shape="line" />
          ))}
          <LegendItem color="var(--color-ink-3)" label="Busy / congested thresholds" shape="dash" />
        </>
      }
      table={table}
    >
      <LineChart
        x={x}
        series={series}
        height={240}
        yMax={100}
        yFormat={(v) => `${v}%`}
        xFormat={(t) => formatClock(t)}
        refLines={[
          { value: state.settings.busyThresholdPct, label: `Busy ${state.settings.busyThresholdPct}%` },
          { value: state.settings.congestedThresholdPct, label: `Congested ${state.settings.congestedThresholdPct}%` },
        ]}
        endLabels
        ariaLabel="Line chart of capacity utilization for the three bathrooms over the last 60 minutes"
      />
    </ChartCard>
  );
}

function EntriesByInterval() {
  const facilities = useFacilities();
  const BUCKET = 15;
  const { categories, series } = useMemo(() => {
    const keyOf = (t: number) => t - (t % (BUCKET * MIN));
    const keys = new Set<number>();
    for (const id of FACILITY_IDS) for (const s of facilities[id].history) keys.add(keyOf(s.t));
    const sorted = [...keys].sort((a, b) => a - b).slice(-14);
    const series: Series[] = FACILITIES.map((m) => {
      const counts = new Map<number, number>();
      for (const s of facilities[m.id].history) counts.set(keyOf(s.t), (counts.get(keyOf(s.t)) ?? 0) + s.entries);
      return { id: m.id, label: m.name.replace(" bathroom", ""), color: floorColor(m.floor), values: sorted.map((k) => counts.get(k) ?? 0) };
    });
    return { categories: sorted.map((k) => formatClock(k).replace(/ [AP]M$/, "")), series };
  }, [facilities]);
  const table = {
    columns: [{ key: "t", label: "Interval start" }, ...series.map((s) => ({ key: s.id, label: s.label, align: "right" as const }))],
    rows: categories.map((c, i) => ({ t: c, ...Object.fromEntries(series.map((s) => [s.id, s.values[i]])) })).reverse(),
  };
  return (
    <ChartCard
      title="Entries per 15 minutes"
      subtitle="Anonymous entry events today, by floor (latest 14 intervals)"
      legend={series.map((s) => <LegendItem key={s.id} color={s.color} label={s.label} />)}
      table={table}
      footnote="The current interval is still in progress."
    >
      <ColumnChart categories={categories} series={series} height={240} labelMax={false} ariaLabel="Grouped column chart of bathroom entries per 15-minute interval by floor" />
    </ChartCard>
  );
}

function EventLog() {
  const facilities = useFacilities();
  const [floor, setFloor] = useState<"all" | FacilityId>("all");
  const events = FACILITY_IDS.flatMap((id) => facilities[id].events)
    .filter((e) => floor === "all" || e.facilityId === floor)
    .sort((a, b) => b.at - a.at)
    .slice(0, 14);
  return (
    <Card
      title="Anonymous event log"
      subtitle="Line crossings as reported by the simulated entrance sensors"
      action={
        <Segmented<"all" | FacilityId>
          size="sm"
          label="Facility filter"
          value={floor}
          onChange={setFloor}
          options={[{ value: "all", label: "All" }, ...FACILITIES.map((m) => ({ value: m.id, label: `${m.floor}F` }))]}
        />
      }
      bodyClassName="px-0 pb-2"
    >
      <div className="overflow-x-auto scroll-thin">
        <table className="w-full min-w-[480px] border-collapse whitespace-nowrap text-[13px]">
          <thead className="bg-canvas text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-5 py-2 font-semibold">Time</th>
              <th scope="col" className="px-3 py-2 font-semibold">Facility · sensor</th>
              <th scope="col" className="px-3 py-2 font-semibold">Event</th>
              <th scope="col" className="px-5 py-2 text-right font-semibold">Est. inside after</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => {
              const m = getFacility(e.facilityId);
              const entry = e.direction === "entry";
              return (
                <tr key={e.id} className="animate-fade-in border-t border-line">
                  <td className="tabular px-5 py-2 text-ink-2">{formatClock(e.at, true)}</td>
                  <td className="px-3 py-2 text-ink">
                    <span className="inline-flex items-center gap-1.5">
                      <FloorDot floor={m.floor} />
                      {m.name}
                      <span className="text-xs text-ink-3">{m.cameraId}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      {entry ? <ArrowUpRight className="size-3.5 text-brand-600" aria-hidden /> : <ArrowDownLeft className="size-3.5 text-ink-3" aria-hidden />}
                      Anonymous {entry ? "entry" : "exit"}
                    </span>
                  </td>
                  <td className="tabular px-5 py-2 text-right font-semibold text-ink">{e.occupancyAfter}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 pt-3 text-xs text-ink-3">
        Each row is a count, not a person. There is no student, image or identity attached to any event.
      </p>
    </Card>
  );
}
