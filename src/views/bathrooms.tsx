"use client";

import { ClipboardList, Cctv, EyeOff, Pause, Play, ShieldCheck, Users } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { BathroomControls } from "@/components/bathroom-controls";
import { CameraView, doorLabel } from "@/components/camera-view";
import { GroupHeading, GroupRow } from "@/components/destination";
import { PrivacySafeguards, SimulationBanner } from "@/components/facility";
import { Field, Modal, Tip, TextInput, useToast } from "@/components/overlay";
import { Badge, Button, Card, LevelBadge, PageHeader, cx, type Tone } from "@/components/ui";
import { entriesInWindow, exitsInWindow } from "@/lib/facility";
import { activeSchedule, blockAt } from "@/lib/schedule";
import { BATHROOM_IDS, CAMERAS, FACILITIES, FLOOR_LABEL, HALLWAY_SENSORS, HALLWAY_ZONES, bathroomGroups, getDestination, getFacility } from "@/lib/school";
import type { ConfidenceLevel, FacilityId } from "@/lib/types";
import { useDemo, useFacilities, useFacilityControls, useNow, useSession, type FacilityView } from "@/state/demo";
import { navigateTo } from "@/state/router";

const MIN = 60_000;

export const CONFIDENCE_META: Record<ConfidenceLevel, { label: string; tone: Tone; help: string }> = {
  high: { label: "High accuracy", tone: "good", help: "Entries and exits add up cleanly." },
  medium: { label: "Medium accuracy", tone: "brand", help: "The counter had to fix at least one impossible count (for example, more exits than entries)." },
  low: { label: "Low accuracy", tone: "warn", help: "Several impossible counts were fixed recently. A staff walkthrough count is recommended." },
  insufficient: { label: "Not enough data", tone: "muted", help: "No recent crossings were counted, or the simulated feed is paused." },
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
  const simulated = useSession().simMode === "simulated";
  const toast = useToast();
  const running = state.settings.cameraFeedRunning && !state.settings.simulationPaused;
  const [correcting, setCorrecting] = useState<FacilityId | null>(null);
  const [managing, setManaging] = useState<FacilityId | null>(null);
  const toggleFeed = () => {
    const on = state.settings.cameraFeedRunning;
    actions.updateSettings({ cameraFeedRunning: !on });
    toast(on ? "Simulated camera feed paused." : "Simulated camera feed resumed.", "info");
  };

  return (
    <>
      <PageHeader
        title="Bathrooms"
        description={
          simulated
            ? "Every bathroom at a glance. Pass numbers come from pass records. Occupancy is an anonymous estimate from simulated entrance counts."
            : "Every bathroom at a glance. Pass numbers come from pass records. Occupancy appears only for entrances with an approved doorway counter."
        }
        actions={
          simulated && (
            <Button variant="secondary" icon={state.settings.cameraFeedRunning ? Pause : Play} onClick={toggleFeed}>
              {state.settings.cameraFeedRunning ? "Pause camera feed" : "Resume camera feed"}
            </Button>
          )
        }
      />
      {simulated && <SimulationBanner />}

      <BathroomTable onCorrect={setCorrecting} onManage={setManaging} />

      {simulated && CAMERAS.length > 0 && (
      <section className="mt-8" aria-labelledby="cameras-h">
        <h2 id="cameras-h" className="font-display text-lg font-semibold text-ink">
          Bathroom entrance cameras
        </h2>
        <p className="mb-3 text-[13px] text-ink-3">
          One simulated camera per floor looks down the hall at that floor&apos;s bathroom entrances. A dot appears when someone crosses the blue count line: blue going in, yellow coming out. No one is
          identified and bathroom interiors are never shown.
        </p>
        <div className="grid gap-4 xl:grid-cols-3">
          {CAMERAS.map((c) => (
            <CameraPanel key={c.id} cameraId={c.id} floor={c.floor} location={c.location} running={running} />
          ))}
        </div>
        {HALLWAY_ZONES.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-600/30 bg-brand-50 px-4 py-3">
            <div className="flex items-start gap-3">
              <Cctv className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
              <div>
                <div className="text-sm font-semibold text-ink">Looking for the hallway and stairwell cameras?</div>
                <p className="text-[13px] text-ink-2">
                  {HALLWAY_ZONES.length} more cameras watch the main hallways and the spaces under the stairwells on every floor, and flag anyone staying during class.
                </p>
              </div>
            </div>
            <Button icon={Cctv} onClick={() => navigateTo("hallways")}>
              Open hallway cameras
            </Button>
          </div>
        )}
      </section>
      )}

      <PassesByPeriod />

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card title="What is monitored" icon={Cctv}>
          <ul className="space-y-2 text-[13px] text-ink-2">
            {CAMERAS.map((c) => (
              <li key={c.id} className="flex gap-2">
                <span className="font-mono text-xs font-semibold text-ink">{c.id}</span> {FLOOR_LABEL[c.floor]} bathroom entrance hallway · {c.location}
              </li>
            ))}
            {HALLWAY_SENSORS.map((z) => (
              <li key={z.id} className="flex gap-2">
                <span className="font-mono text-xs font-semibold text-ink">{z.id}</span> {z.name} (anonymous hallway counter)
              </li>
            ))}
            <li className="flex items-start gap-2 pt-1 font-medium text-ink">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden /> Not monitored: bathroom interiors, classrooms, offices and every other area.
            </li>
          </ul>
          <p className="mt-3 text-xs text-ink-3">
            {simulated ? "All of these are simulated for this demo. No real camera or sensor is connected." : "Only entrances with an approved doorway counter are monitored. See Hallway Intelligence for what is reporting."}
          </p>
        </Card>
        <Card title="Privacy safeguards" icon={ShieldCheck}>
          <PrivacySafeguards />
        </Card>
      </div>
      {correcting && <CorrectionDialog id={correcting} onClose={() => setCorrecting(null)} />}
      {managing && (
        <BathroomControls
          id={managing}
          onClose={() => setManaging(null)}
          onCorrect={() => {
            setCorrecting(managing);
            setManaging(null);
          }}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Every bathroom, right now                                           */
/* ------------------------------------------------------------------ */

function AutoLabel({ id }: { id: FacilityId }) {
  const { state } = useDemo();
  const on = state.settings.autoApproval.enabled && state.settings.policies[id].approval === "auto";
  return <div className={cx("text-xs", on ? "text-ink-2" : "text-ink-3")}>{on ? "Auto-approves if room" : "Teacher approves"}</div>;
}

function BathroomTable({ onCorrect, onManage }: { onCorrect: (id: FacilityId) => void; onManage: (id: FacilityId) => void }) {
  const { state } = useDemo();
  const facilities = useFacilities();
  const now = useNow();
  const block = blockAt(now);
  const passesOut = state.passes.filter((p) => p.status === "active" && BATHROOM_IDS.includes(p.destinationId as FacilityId)).length;
  const inside = BATHROOM_IDS.reduce((a, id) => a + facilities[id].occupancy, 0);
  const periodStart = new Date(now).setUTCHours(0, 0, 0, 0) + block.start * MIN;

  return (
    <section className="mt-6" aria-labelledby="now-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 id="now-h" className="font-display text-lg font-semibold text-ink">
          Right now
        </h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-navy-900 px-2.5 py-1 font-semibold text-white">
            <ClipboardList className="size-3.5" aria-hidden /> {passesOut} bathroom passes active
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 font-semibold text-brand-700">
            <Users className="size-3.5" aria-hidden /> about {inside} people inside (estimate)
          </span>
        </div>
      </div>
      {/* Phones: one card per bathroom */}
      <div className="space-y-5 md:hidden">
        {bathroomGroups().map((g) => (
          <section key={g.key} aria-label={g.label}>
            <GroupHeading>{g.label}</GroupHeading>
            <ul className="space-y-2">
              {g.ids.map(getFacility).map((m) => {
                const f = facilities[m.id];
                const pol = state.settings.policies[m.id];
                const active = state.passes.filter((p) => p.status === "active" && p.destinationId === m.id).length;
                const thisPeriod = state.passes.filter((p) => p.destinationId === m.id && p.requestedAt >= periodStart && p.requestedAt <= now).length;
                const avail = !pol.enabled ? "Not offered" : pol.status === "available" ? "Open" : pol.status === "closed" ? "Closed" : "Unavailable";
                return (
                  <li key={m.id} className="rounded-xl border border-line bg-white p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-ink">{getDestination(m.id).name}</div>
                        <div className={cx("text-xs font-semibold", avail === "Open" ? "text-good-ink" : avail === "Not offered" ? "text-ink-3" : "text-crit-ink")}>{avail}</div>
                        <AutoLabel id={m.id} />
                      </div>
                      <LevelBadge level={f.level} />
                    </div>
                    <dl className="tabular mt-2 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-ink-3">Active passes</dt>
                        <dd className="font-semibold text-ink">
                          {active} of {pol.maxConcurrent}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-3">Est. inside</dt>
                        <dd className="font-semibold text-ink">
                          {f.occupancy} of {f.capacity}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-3">This period</dt>
                        <dd className="font-semibold text-ink">{thisPeriod}</dd>
                      </div>
                    </dl>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <ConfidenceBadge facility={f} />
                      <span className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" onClick={() => onCorrect(m.id)}>
                          Correct occupancy
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => onManage(m.id)} aria-label={`Manage ${getDestination(m.id).name}`}>
                          Manage
                        </Button>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <div className="relative hidden overflow-x-auto rounded-2xl border border-line bg-white md:block">
        <table className="w-full min-w-[980px] border-collapse text-sm">
          <thead className="bg-canvas text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Bathroom</th>
              <th scope="col" className="px-4 py-3 font-semibold">Availability</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Active passes</th>
              <th scope="col" className="px-4 py-3 font-semibold">Estimated inside</th>
              <th scope="col" className="px-4 py-3 font-semibold">Status</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Passes {block.kind === "class" || block.kind === "lunch" ? `in ${block.short}` : "this period"}</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {bathroomGroups().map((g) => (
              <Fragment key={g.key}>
                <GroupRow label={g.label} colSpan={7} />
                {g.ids.map(getFacility).map((m) => {
                  const f = facilities[m.id];
                  const pol = state.settings.policies[m.id];
                  const active = state.passes.filter((p) => p.status === "active" && p.destinationId === m.id).length;
                  const thisPeriod = state.passes.filter((p) => p.destinationId === m.id && p.requestedAt >= periodStart && p.requestedAt <= now).length;
                  const avail = !pol.enabled ? "Not offered" : pol.status === "available" ? "Open" : pol.status === "closed" ? "Closed" : "Unavailable";
                  return (
                    <tr key={m.id} className="border-t border-line">
                      <th scope="row" className="px-4 py-3 text-left font-normal">
                        <div className="font-semibold text-ink">{getDestination(m.id).name}</div>
                        <div className="text-xs text-ink-3">{getDestination(m.id).location}</div>
                      </th>
                      <td className="px-4 py-3">
                        <span className={cx("text-[13px] font-semibold", avail === "Open" ? "text-good-ink" : avail === "Not offered" ? "text-ink-3" : "text-crit-ink")}>{avail}</span>
                        {pol.statusReason && pol.status !== "available" && <div className="text-xs text-ink-3">{pol.statusReason}</div>}
                        <AutoLabel id={m.id} />
                      </td>
                      <td className="tabular px-4 py-3 text-right text-ink">
                        {active} <span className="text-ink-3">of {pol.maxConcurrent}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="tabular text-ink">
                          {f.occupancy} <span className="text-ink-3">of {f.capacity}</span>
                        </div>
                        <ConfidenceBadge facility={f} />
                      </td>
                      <td className="px-4 py-3">
                        <LevelBadge level={f.level} />
                      </td>
                      <td className="tabular px-4 py-3 text-right font-semibold text-ink">{thisPeriod}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => onCorrect(m.id)}>
                            Correct occupancy
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => onManage(m.id)} aria-label={`Manage ${getDestination(m.id).name}`}>
                            Manage
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-3">
        Active passes and estimated occupancy are measured separately and usually differ. A pass is not proof that someone is inside a bathroom, and an entrance count is never linked to a
        student.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Camera panel                                                        */
/* ------------------------------------------------------------------ */

export function CameraPanel({ cameraId, floor, location, running }: { cameraId: string; floor: 1 | 2 | 3; location: string; running: boolean }) {
  const facilities = useFacilities();
  const now = useNow();
  const ids = FACILITIES.filter((f) => f.floor === floor).map((f) => f.id);
  const since = now - 30 * MIN;
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-white" aria-label={`${cameraId} ${FLOOR_LABEL[floor]} bathroom entrances`}>
      <div className="bg-[#101418]">
        <CameraView cameraId={cameraId} location={location} doors={ids.map((id) => ({ id, events: facilities[id].events }))} now={now} running={running} />
      </div>
      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">{FLOOR_LABEL[floor]} bathroom entrances</h3>
          <span className="text-xs text-ink-3">Last 30 min</span>
        </div>
        <table className="w-full text-[13px]">
          <thead className="text-left text-[11px] text-ink-3">
            <tr>
              <th scope="col" className="pb-1 font-medium">Entrance</th>
              <th scope="col" className="pb-1 text-right font-medium">In</th>
              <th scope="col" className="pb-1 text-right font-medium">Out</th>
              <th scope="col" className="pb-1 text-right font-medium">Inside</th>
              <th scope="col" className="pb-1 pl-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const f = facilities[id];
              return (
                <tr key={id} className="border-t border-line">
                  <th scope="row" className="py-1.5 text-left font-medium text-ink">{doorLabel(id)}</th>
                  <td className="tabular py-1.5 text-right">{entriesInWindow(f.history, since - (since % MIN))}</td>
                  <td className="tabular py-1.5 text-right">{exitsInWindow(f.history, since - (since % MIN))}</td>
                  <td className="tabular py-1.5 text-right font-semibold">
                    {f.occupancy}/{f.capacity}
                  </td>
                  <td className="py-1.5 pl-3">
                    <span className="flex flex-wrap items-center gap-1">
                      <LevelBadge level={f.level} />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-ink-3">
          Sensor accuracy:{" "}
          {ids
            .map((id) => `${doorLabel(id)} ${CONFIDENCE_META[facilities[id].confidence.level].label.replace(" accuracy", "").toLowerCase()}`)
            .join(" · ")}
        </p>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Bathroom passes per facility and period (pass records)              */
/* ------------------------------------------------------------------ */

function PassesByPeriod() {
  const { state } = useDemo();
  const now = useNow();
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
  const periods = activeSchedule().periods.filter((p) => midnight + p.start * MIN <= now);
  const rows = useMemo(
    () =>
      BATHROOM_IDS.map((id) => {
        const counts = periods.map((p) => state.passes.filter((x) => x.destinationId === id && x.requestedAt >= midnight + p.start * MIN && x.requestedAt < midnight + p.end * MIN).length);
        const prev = counts.slice(0, -1);
        const avg = prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : 0;
        const cur = counts[counts.length - 1] ?? 0;
        return { id, counts, unusual: cur >= 4 && cur >= 1.6 * Math.max(1, avg), avg };
      }),
    [state.passes, periods, midnight],
  );
  if (!periods.length) return null;
  const flagged = rows.filter((r) => r.unusual);
  return (
    <section className="mt-8" aria-labelledby="period-h">
      <h2 id="period-h" className="font-display text-lg font-semibold text-ink">
        Bathroom passes by period today
      </h2>
      <p className="mb-3 text-[13px] text-ink-3">Counted from pass requests. Bathrooms well above their usual rate this period are highlighted.</p>
      {flagged.length > 0 && (
        <p role="status" className="mb-3 rounded-xl border border-warn/50 bg-warn-bg/60 px-3 py-2 text-[13px] text-ink">
          Higher than usual this period: {flagged.map((r) => `${getDestination(r.id).name} (${r.counts[r.counts.length - 1]} vs about ${Math.round(r.avg)} per period)`).join("; ")}.
        </p>
      )}
      <div className="relative overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[600px] border-collapse text-sm">
          <thead className="bg-canvas text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Bathroom</th>
              {periods.map((p) => (
                <th key={p.id} scope="col" className="px-3 py-2.5 text-right font-semibold">
                  {p.short}
                </th>
              ))}
              <th scope="col" className="px-4 py-2.5 text-right font-semibold">Today</th>
            </tr>
          </thead>
          <tbody>
            {bathroomGroups().map((g) => (
              <Fragment key={g.key}>
                <GroupRow label={g.label} colSpan={periods.length + 2} />
                {rows
                  .filter((r) => g.ids.includes(r.id))
                  .map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <th scope="row" className="px-4 py-2 text-left font-medium text-ink">{getDestination(r.id).name}</th>
                      {r.counts.map((c, i) => (
                        <td key={i} className={cx("tabular px-3 py-2 text-right", i === r.counts.length - 1 && r.unusual ? "bg-warn-bg font-bold text-ink" : "text-ink-2")}>
                          {c}
                        </td>
                      ))}
                      <td className="tabular px-4 py-2 text-right font-semibold text-ink">{r.counts.reduce((a, b) => a + b, 0)}</td>
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Manual correction                                                   */
/* ------------------------------------------------------------------ */

function CorrectionDialog({ id, onClose }: { id: FacilityId; onClose: () => void }) {
  const f = useFacilities()[id];
  const controls = useFacilityControls();
  const toast = useToast();
  const m = getFacility(id);
  const simulated = useSession().simMode === "simulated";
  const [observed, setObserved] = useState<string>("");
  const [reason, setReason] = useState("Hallway walkthrough count");
  const value = Number(observed);
  const valid = observed.trim() !== "" && Number.isInteger(value) && value >= 0 && value <= f.capacity * 2;
  const submit = () => {
    if (!valid || !reason.trim()) return;
    controls.correct(id, value, reason.trim());
    toast(`${m.name} estimate set to ${value}. Saved in the change history.`, "good");
    onClose();
  };
  return (
    <Modal title={`Correct occupancy: ${m.name}`} description={`Replace the current estimate with a number a staff member observed.${simulated ? " This is a simulation: the walkthrough button reads the simulator's true count." : ""}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3 rounded-xl bg-canvas p-3 text-sm">
        <div>
          <div className="text-xs text-ink-3">Current estimate</div>
          <div className="font-display text-xl font-bold text-ink">
            {f.occupancy}
            <span className="text-sm font-semibold text-ink-3"> / {f.capacity}</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-ink-3">Sensor accuracy</div>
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
            {simulated && (
              <Button type="button" variant="secondary" icon={Users} onClick={() => setObserved(String(controls.walkthrough(id)))}>
                Simulate walkthrough count
              </Button>
            )}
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

