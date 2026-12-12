"use client";

import { ArrowDownLeft, ArrowUpRight, Cctv, ClipboardCheck, ClipboardList, EyeOff, Pause, Play, ScanLine, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { ChartCard, ColumnChart, LegendItem, LineChart, type Series } from "@/components/charts";
import { InsightCard, PrivacySafeguards, SimulationBanner, floorColor, useInsights } from "@/components/facility";
import { Field, Modal, Tip, TextInput, useToast } from "@/components/overlay";
import { Badge, Button, Card, FloorDot, LevelBadge, Meter, PageHeader, Segmented, cx, type Tone } from "@/components/ui";
import type { ConfidenceLevel } from "@/lib/types";
import { exitsInWindow, entriesInWindow } from "@/lib/facility";
import { formatClock } from "@/lib/format";
import { hashString } from "@/lib/random";
import { FACILITIES, FACILITY_IDS, getFacility } from "@/lib/school";
import type { CameraEvent, FacilityId } from "@/lib/types";
import { useDemo, useFacilities, useFacilityControls, useNow, type FacilityView } from "@/state/demo";

const MIN = 60_000;

export const CONFIDENCE_META: Record<ConfidenceLevel, { label: string; tone: Tone; help: string }> = {
  high: { label: "High confidence", tone: "good", help: "Entries and exits reconcile cleanly." },
  medium: { label: "Medium confidence", tone: "brand", help: "The counter had to reconcile at least one impossible count." },
  low: { label: "Low confidence", tone: "warn", help: "Several impossible counts were reconciled recently. A staff walkthrough count is recommended." },
  insufficient: { label: "Insufficient data", tone: "muted", help: "No recent crossings were counted, or the simulated feed is paused." },
};

export function ConfidenceBadge({ facility }: { facility: FacilityView }) {
  const meta = CONFIDENCE_META[facility.confidence.level];
  return (
    <Tip label={`${meta.help} ${facility.confidence.reasons.join(". ")}`}>
      <Badge tone={meta.tone}>
        <span tabIndex={0}>{meta.label}</span>
      </Badge>
    </Tip>
  );
}

export function BathroomIntelligenceView() {
  const { state, actions } = useDemo();
  const insights = useInsights();
  const toast = useToast();
  const running = state.settings.cameraFeedRunning;
  const [correcting, setCorrecting] = useState<FacilityId | null>(null);
  const toggleFeed = () => {
    actions.updateSettings(
      { cameraFeedRunning: !running },
      { action: "settings.changed", target: "Simulated camera feed", prev: running ? "Running" : "Paused", next: running ? "Paused" : "Running" },
    );
    toast(running ? "Simulated feed paused. Estimates will show insufficient data until it resumes." : "Simulated feed resumed.", "info");
  };

  return (
    <>
      <PageHeader
        title="Bathroom Intelligence"
        description="Anonymous entrance-zone analytics for each monitored bathroom: entry and exit counts, estimated occupancy, trends and congestion. No faces, identities or interiors."
        actions={
          <Button
            variant={running ? "secondary" : "primary"}
            icon={running ? Pause : Play}
            onClick={toggleFeed}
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
            <CameraPanel key={id} id={id} onCorrect={() => setCorrecting(id)} />
          ))}
        </div>
      </section>

      <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Reconciliation onCorrect={setCorrecting} />
        <RecordsStaySeparate />
      </div>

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
              <li>If the count becomes impossible (below zero or above capacity), the estimate is clamped and the adjustment is recorded, which lowers confidence until staff correct it.</li>
            </ol>
            <p className="mt-3 text-xs text-ink-3">
              Occupancy is a physical estimate for a facility. It is separate from pass duration, which is a digital record of when a pass
              started and ended.
            </p>
          </Card>
        </div>
      </div>
      {correcting && <CorrectionDialog id={correcting} onClose={() => setCorrecting(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Reconciliation and manual correction                                */
/* ------------------------------------------------------------------ */

function Reconciliation({ onCorrect }: { onCorrect: (id: FacilityId) => void }) {
  const facilities = useFacilities();
  const now = useNow();
  const flagged = FACILITY_IDS.filter((id) => ["low", "insufficient"].includes(facilities[id].confidence.level));
  return (
    <Card title="Estimate confidence and reconciliation" subtitle="How much to trust each occupancy estimate right now" icon={ClipboardCheck} bodyClassName="px-0 pb-2">
      {flagged.length > 0 && (
        <div role="status" className="mx-5 mb-3 flex gap-2 rounded-xl bg-warn-bg px-3 py-2.5 text-[13px] text-warn-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {flagged.map((id) => getFacility(id).name).join(", ")} {flagged.length === 1 ? "has" : "have"} an uncertain estimate. Treat
            {flagged.length === 1 ? " its" : " their"} occupancy as approximate until a staff walkthrough count corrects it.
          </span>
        </div>
      )}
      <div className="relative overflow-x-auto scroll-thin">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="bg-canvas text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-5 py-2 font-semibold">Facility</th>
              <th scope="col" className="px-3 py-2 font-semibold">Confidence</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Adjustments</th>
              <th scope="col" className="px-3 py-2 font-semibold">Last adjustment</th>
              <th scope="col" className="px-3 py-2 font-semibold">Last staff correction</th>
              <th scope="col" className="px-5 py-2 text-right font-semibold">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {FACILITY_IDS.map((id) => {
              const f = facilities[id];
              const m = getFacility(id);
              return (
                <tr key={id} className="border-t border-line align-top">
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-1.5 font-medium text-ink">
                      <FloorDot floor={m.floor} />
                      {m.name}
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-3">
                      Estimate {f.occupancy} of {f.capacity}
                      {f.discrepancy ? ` · ${f.discrepancy > 0 ? "+" : ""}${f.discrepancy} net clamped` : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <ConfidenceBadge facility={f} />
                    <span className="mt-1 block max-w-[220px] text-xs text-ink-3">{f.confidence.reasons[0]}</span>
                  </td>
                  <td className="tabular px-3 py-2.5 text-right font-semibold text-ink">{f.adjustments}</td>
                  <td className="tabular px-3 py-2.5 text-ink-2">{f.lastAdjustmentAt ? `${formatClock(f.lastAdjustmentAt)} · ${Math.max(0, Math.round((now - f.lastAdjustmentAt) / MIN))} min ago` : "None"}</td>
                  <td className="tabular px-3 py-2.5 text-ink-2">{f.lastCorrectionAt ? formatClock(f.lastCorrectionAt) : "None today"}</td>
                  <td className="px-5 py-2.5 text-right">
                    <Button size="sm" variant={["low", "insufficient"].includes(f.confidence.level) ? "primary" : "secondary"} onClick={() => onCorrect(id)}>
                      Correct count
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 pt-3 text-xs text-ink-3">
        Adjustments are a data-quality signal for each sensor, not a behavior measure. Corrections are recorded in the audit log.
      </p>
    </Card>
  );
}

function CorrectionDialog({ id, onClose }: { id: FacilityId; onClose: () => void }) {
  const f = useFacilities()[id];
  const controls = useFacilityControls();
  const toast = useToast();
  const m = getFacility(id);
  const [observed, setObserved] = useState<string>("");
  const [reason, setReason] = useState("Hallway walkthrough count");
  const value = Number(observed);
  const valid = observed.trim() !== "" && Number.isInteger(value) && value >= 0 && value <= f.capacity * 2;
  const submit = () => {
    if (!valid || !reason.trim()) return;
    controls.correct(id, value, reason.trim());
    toast(`${m.name} estimate set to ${value}. Logged in the audit log.`, "good");
    onClose();
  };
  return (
    <Modal title={`Correct ${m.name} count`} description="Replace the current estimate with a number a staff member observed. This is a simulation: the walkthrough button reads the simulator's true count." onClose={onClose}>
      <div className="grid grid-cols-2 gap-3 rounded-xl bg-canvas p-3 text-sm">
        <div>
          <div className="text-xs text-ink-3">Current estimate</div>
          <div className="font-display text-xl font-bold text-ink">
            {f.occupancy}
            <span className="text-sm font-semibold text-ink-3"> / {f.capacity}</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-ink-3">Confidence</div>
          <div className="mt-1">
            <ConfidenceBadge facility={f} />
          </div>
        </div>
      </div>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Observed people inside" hint="Count from the hallway or a custodial check. Never record who.">
          <div className="flex flex-wrap gap-2">
            <TextInput type="number" min={0} max={f.capacity * 2} inputMode="numeric" value={observed} onChange={(e) => setObserved(e.target.value)} className="w-28" aria-label="Observed people inside" />
            <Button type="button" variant="secondary" icon={Users} onClick={() => setObserved(String(controls.walkthrough(id)))}>
              Simulate walkthrough count
            </Button>
          </div>
        </Field>
        <Field label="Reason (required)">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the count is being corrected" />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {["Hallway walkthrough count", "Custodial check", "Sensor reset after maintenance"].map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full border border-line px-2.5 py-1 text-xs text-ink-2 hover:border-brand-300 hover:text-ink">
                {r}
              </button>
            ))}
          </div>
        </Field>
        {observed !== "" && !valid && <p className="text-xs text-crit-ink">Enter a whole number from 0 to {f.capacity * 2}.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || !reason.trim()}>
            Apply correction
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Shows pass records and anonymous counts next to each other without ever joining them. */
function RecordsStaySeparate() {
  const { state } = useDemo();
  const facilities = useFacilities();
  const passesOut = state.passes.filter((p) => p.status === "active" && FACILITY_IDS.includes(p.destinationId as FacilityId)).length;
  const inside = FACILITY_IDS.reduce((a, id) => a + facilities[id].occupancy, 0);
  return (
    <Card title="Pass records and anonymous counts stay separate" icon={ShieldCheck}>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-navy-900 p-3 text-white">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-navy-200">
            <ClipboardList className="size-3.5" aria-hidden /> Pass records
          </div>
          <div className="mt-1 font-display text-2xl font-bold">{passesOut}</div>
          <div className="text-xs text-navy-200">active bathroom passes</div>
        </div>
        <div className="rounded-xl bg-brand-50 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-700">
            <Cctv className="size-3.5" aria-hidden /> Anonymous counts
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">{inside}</div>
          <div className="text-xs text-ink-2">estimated people inside</div>
        </div>
      </div>
      <ul className="mt-3 space-y-1.5 text-[13px] text-ink-2">
        <li>• The two numbers usually differ. Anyone can enter a bathroom, with or without a pass, and a pass includes walking time.</li>
        <li>• An entrance event is never attributed to a pass, and a pass never confirms that a student entered a bathroom.</li>
        <li>• Corrections change only the anonymous estimate. They never touch a student&apos;s pass record.</li>
      </ul>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Camera schematic panel                                              */
/* ------------------------------------------------------------------ */

function CameraPanel({ id, onCorrect }: { id: FacilityId; onCorrect: () => void }) {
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
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2">
        <ConfidenceBadge facility={f} />
        <button type="button" onClick={onCorrect} className="text-xs font-semibold text-brand-600 hover:text-brand-700">
          Correct count
        </button>
      </div>
      {(f.confidence.level === "low" || f.confidence.level === "insufficient") && (
        <p className="mx-4 mt-2 flex gap-1.5 rounded-lg bg-warn-bg px-2.5 py-1.5 text-xs text-warn-ink">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {f.confidence.reasons[0] ?? "Estimate uncertain"}
        </p>
      )}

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

const EVENT_LABEL: Record<CameraEvent["direction"], string> = { entry: "Anonymous entry", exit: "Anonymous exit", correction: "Staff count correction" };

function EventIcon({ direction }: { direction: CameraEvent["direction"] }) {
  if (direction === "entry") return <ArrowUpRight className="size-3.5" aria-hidden />;
  if (direction === "exit") return <ArrowDownLeft className="size-3.5" aria-hidden />;
  return <ClipboardCheck className="size-3.5" aria-hidden />;
}

function EventRow({ e, compact }: { e: CameraEvent; compact?: boolean }) {
  const entry = e.direction === "entry";
  return (
    <li className={cx("flex items-center gap-3 px-4", compact ? "py-2" : "py-2.5")}>
      <span className={cx("grid size-6 shrink-0 place-items-center rounded-md", entry ? "bg-brand-50 text-brand-700" : e.direction === "correction" ? "bg-warn-bg text-warn-ink" : "bg-canvas text-ink-2")}>
        <EventIcon direction={e.direction} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{EVENT_LABEL[e.direction]}</span>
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
  const crossings = facility.events.filter((e) => e.direction !== "correction");
  const recent = crossings.filter((e) => e.at >= now - 3200).slice(0, 8);
  const last = crossings[0];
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
                    <span className={cx("inline-flex items-center gap-1 font-medium", entry ? "text-ink [&_svg]:text-brand-600" : "text-ink [&_svg]:text-ink-3")}>
                      <EventIcon direction={e.direction} />
                      {EVENT_LABEL[e.direction]}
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
