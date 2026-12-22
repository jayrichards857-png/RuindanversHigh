"use client";

import { Activity, BellRing, Cable, Cctv, CircleCheck, Clock3, EyeOff, Footprints, KeyRound, MessageSquareShare, Pause, Play, RotateCcw, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { WatchAreaView } from "@/components/watch-area-view";
import { useToast } from "@/components/overlay";
import { PassCheckDialog } from "@/components/pass-check";
import { AreaBadge } from "@/components/area-status";
import { PrivacySafeguards, SimulationBanner } from "@/components/facility";
import { Badge, Button, Card, EmptyState, LevelBadge, PageHeader, Segmented, StatTile, cx } from "@/components/ui";
import { formatClock } from "@/lib/format";
import { blockAt } from "@/lib/schedule";
import { DOORWAY_SENSORS, FACILITIES, FLOOR_LABEL, HALLWAY_SENSORS, HALLWAY_ZONES, getFacility } from "@/lib/school";
import type { CongestionLevel, FloorId, OpsAlert, View, WatchZone, ZoneState } from "@/lib/types";
import { crossingsLast30, inView, lingerMinutes, lingering } from "@/lib/zones";
import { useAreas, useDemo, useFacilities, useNow, useSession, useWatchAreas, type FacilityView } from "@/state/demo";
import { CONFIDENCE_META, DoorwayPanel } from "./bathrooms";

const MIN = 60_000;
const RANK: Record<CongestionLevel, number> = { normal: 0, busy: 1, congested: 2 };

/** Alerts that come from anonymous counts (never from a student's records). */
const isPatternAlert = (a: OpsAlert) => a.source === "anonymous-sensors";

/**
 * Hallway Intelligence: anonymous traffic near bathroom entrances, hallway and
 * stairwell cameras with watch areas, and the alerts that need a person to look. Patterns only: nothing here identifies
 * a student or decides that a rule was broken.
 */
export function HallwaysView({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state, actions } = useDemo();
  const session = useSession();
  const facilities = useFacilities();
  const now = useNow();
  const toast = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  const simulated = session.simMode === "simulated";
  const feedOn = state.settings.cameraFeedRunning;
  const running = simulated ? feedOn && !state.settings.simulationPaused : true;

  // An entrance counts as monitored only if it has a sensor: always in the demo
  // (simulated), and in a real school only once a device has reported.
  const monitored = FACILITIES.filter((f) => simulated || facilities[f.id].events.length > 0);
  const unmonitored = FACILITIES.filter((f) => !monitored.includes(f));
  const crossings = monitored.reduce((n, f) => n + facilities[f.id].entriesLast30, 0);
  const busyAreas = monitored.filter((f) => facilities[f.id].level !== "normal");
  const review = state.alerts.filter((a) => isPatternAlert(a) && a.status !== "resolved").sort((a, b) => b.updatedAt - a.updatedAt);
  const recentAlerts = state.alerts.filter((a) => isPatternAlert(a) && now - a.updatedAt < 3 * 60 * MIN).sort((a, b) => b.updatedAt - a.updatedAt);
  const activity = state.activity.filter((e) => e.kind === "facility").slice(0, 8);
  const watch = useWatchAreas();
  const zones = simulated && watch ? HALLWAY_ZONES : [];
  const limit = lingerMinutes(state.settings);
  const inClass = blockAt(now).kind === "class";
  const zonesDescription = zones.length
    ? "Anonymous traffic at bathroom entrances, hallway and stairwell cameras, and the alerts that need a staff member to take a look."
    : "Anonymous traffic near bathroom entrances, and the alerts that need a staff member to take a look.";
  const lingeringAreas = inClass ? zones.filter((z) => lingering(watch?.[z.id], limit).length > 0) : [];

  const toggleFeed = () => {
    actions.updateSettings({ cameraFeedRunning: !feedOn });
    toast(feedOn ? "Simulated sensors paused." : "Simulated sensors resumed.", "info");
  };

  const status = !simulated
    ? monitored.length
      ? { value: "On", sub: `${monitored.length} of ${FACILITIES.length} entrances reporting`, tone: "good" as const, icon: CircleCheck }
      : { value: "Off", sub: "No doorway sensor connected", tone: "navy" as const, icon: Cable }
    : running
      ? { value: "Running", sub: "Simulated sensors", tone: "good" as const, icon: Activity }
      : { value: "Paused", sub: state.settings.simulationPaused ? "Demo simulation paused" : "Simulated sensors paused", tone: "warn" as const, icon: Pause };

  return (
    <>
      <PageHeader
        title="Hallway Intelligence"
        description={zonesDescription}
        actions={
          simulated && (
            <>
              <Button variant="secondary" icon={feedOn ? Pause : Play} onClick={toggleFeed}>
                {feedOn ? "Pause simulated sensors" : "Resume simulated sensors"}
              </Button>
              <Button variant="secondary" icon={RotateCcw} onClick={() => setConfirmReset(true)}>
                Reset demo
              </Button>
            </>
          )
        }
      />
      {simulated ? <SimulationBanner /> : <HardwareStatus reporting={monitored.length} />}

      <div role="note" className="mt-4 grid gap-3 rounded-2xl border border-line bg-white p-4 sm:grid-cols-2">
        <div className="flex gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-warn-bg text-warn-ink">
            <Footprints className="size-5" aria-hidden />
          </span>
          <div>
            <div className="text-sm font-semibold text-ink">An unusual pattern is not a rule violation</div>
            <p className="text-[13px] text-ink-2">
              These alerts come from anonymous people-counts. They can suggest that an area needs a staff member nearby. They never show who was there or that anyone broke a rule.
            </p>
          </div>
        </div>
        <div className="flex gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div>
            <div className="text-sm font-semibold text-ink">Student alerts come from passes, not cameras</div>
            <p className="text-[13px] text-ink-2">
              Alerts about a specific student come only from pass records, return confirmations or staff reports. RealPass never makes a discipline decision on its own.
            </p>
          </div>
        </div>
      </div>

      <div className={cx("mt-6 grid grid-cols-2 gap-3", zones.length ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
        <StatTile label="Monitoring" value={status.value} sub={status.sub} icon={status.icon} tone={status.tone} />
        <StatTile label="Entrance crossings" value={monitored.length ? crossings : "—"} sub={monitored.length ? "Last 30 minutes · anonymous count" : "Nothing is being counted"} icon={Footprints} />
        <StatTile label="Busy or congested" value={monitored.length ? busyAreas.length : "—"} sub={busyAreas.length ? busyAreas.map((f) => f.name).slice(0, 2).join(", ") : "All areas normal"} icon={TriangleAlert} tone={busyAreas.some((f) => facilities[f.id].level === "congested") ? "crit" : busyAreas.length ? "warn" : "good"} />
        {zones.length > 0 && (
          <StatTile
            label="Staying during class"
            value={inClass ? lingeringAreas.length : "—"}
            sub={!inClass ? "Only checked during class" : lingeringAreas.length ? lingeringAreas.map((z) => z.name).slice(0, 2).join(", ") : `No one past ${limit} min in a watch area`}
            icon={Cctv}
            tone={lingeringAreas.length ? "warn" : "good"}
          />
        )}
        <StatTile label="Needs staff review" value={review.length} sub={review.length ? "See the list below" : "Nothing waiting"} icon={BellRing} tone={review.length ? "warn" : "good"} emphasis={review.some((a) => a.severity === "critical")} />
      </div>

      {zones.length > 0 && <WatchAreas zones={zones} states={watch ?? {}} running={running} limit={limit} inClass={inClass} />}

      {!simulated && <AreasNow onNavigate={onNavigate} />}

      <section className="mt-8" aria-labelledby="review-h">
        <h2 id="review-h" className="font-display text-lg font-semibold text-ink">
          Alerts needing staff review
        </h2>
        <p className="mb-3 text-[13px] text-ink-3">Ask a nearby staff member to walk by, or mark the alert reviewed. Nothing here is sent to a student or a parent.</p>
        {review.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {review.map((a) => (
              <ReviewCard key={a.id} alert={a} />
            ))}
          </div>
        ) : (
          <EmptyState icon={CircleCheck} title="Nothing needs review" body={monitored.length ? "Traffic matches what we'd expect right now." : "Alerts appear here once a doorway sensor is connected and reporting."} />
        )}
      </section>

      <section className="mt-8" aria-labelledby="traffic-h">
        <h2 id="traffic-h" className="font-display text-lg font-semibold text-ink">
          Traffic levels
        </h2>
        <p className="mb-3 text-[13px] text-ink-3">People going in at each bathroom entrance in the last 30 minutes, compared with a normal day at this time.</p>
        <TrafficTable rows={monitored.map((f) => facilities[f.id])} simulated={simulated} />
        {unmonitored.length > 0 && (
          <p className="mt-2 flex items-start gap-2 text-[13px] text-ink-3">
            <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            Not monitored (no sensor reporting): {unmonitored.map((f) => f.name).join(", ")}. RealPass uses pass records for these.
          </p>
        )}
      </section>

      {simulated && DOORWAY_SENSORS.length > 0 && (
        <section className="mt-8" aria-labelledby="feeds-h">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="feeds-h" className="font-display text-lg font-semibold text-ink">
              Bathroom doorway sensors
            </h2>
            <Badge tone="warn">Simulated</Badge>
            {!running && <Badge tone="muted">Paused</Badge>}
          </div>
          <p className="mb-3 text-[13px] text-ink-3">
            Two light beams at each bathroom door count people in and out. There is no camera at a bathroom or its entrance.
          </p>
          <div className="grid gap-4 xl:grid-cols-3">
            {DOORWAY_SENSORS.map((c) => (
              <DoorwayPanel key={c.id} sensorId={c.id} floor={c.floor} location={c.location} running={running} />
            ))}
          </div>
        </section>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card title="Recent activity" icon={Clock3}>
          {recentAlerts.length || activity.length ? (
            <ul className="divide-y divide-line text-[13px]">
              {recentAlerts.slice(0, 5).map((a) => (
                <li key={a.id} className="flex items-start gap-2 py-2">
                  <span className="tabular w-16 shrink-0 text-ink-3">{formatClock(a.updatedAt)}</span>
                  <span className="min-w-0 flex-1 text-ink">
                    {a.title} <span className="text-ink-3">· {a.status === "resolved" ? "reviewed" : a.status === "acknowledged" ? "staff asked to check" : "waiting for review"}</span>
                  </span>
                </li>
              ))}
              {activity.map((e, i) => (
                <li key={`${e.at}-${i}`} className="flex items-start gap-2 py-2">
                  <span className="tabular w-16 shrink-0 text-ink-3">{formatClock(e.at)}</span>
                  <span className="min-w-0 flex-1 text-ink">{e.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-3">No hallway activity yet today.</p>
          )}
        </Card>
        <Card title="What is monitored" icon={Cctv}>
          <ul className="space-y-2 text-[13px] text-ink-2">
            {simulated &&
              DOORWAY_SENSORS.map((c) => (
                <li key={c.id} className="flex gap-2">
                  <span className="font-mono text-xs font-semibold text-ink">{c.id}</span> {FLOOR_LABEL[c.floor]} bathroom doors · {c.location} (simulated light beams, no camera)
                </li>
              ))}
            {zones.map((z) => (
              <li key={z.id} className="flex gap-2">
                <span className="font-mono text-xs font-semibold text-ink">{z.id}</span> {z.name} · {FLOOR_LABEL[z.floor].toLowerCase()} (simulated hallway camera, anonymous figures only)
              </li>
            ))}
            {simulated &&
              HALLWAY_SENSORS.map((z) => (
                <li key={z.id} className="flex gap-2">
                  <span className="font-mono text-xs font-semibold text-ink">{z.id}</span> {z.name} (simulated anonymous hallway counter)
                </li>
              ))}
            {!simulated &&
              (monitored.length ? (
                monitored.map((f) => (
                  <li key={f.id}>
                    {f.name} entrance · anonymous doorway counter
                  </li>
                ))
              ) : (
                <li>No areas are monitored. No camera or sensor is connected.</li>
              ))}
            <li className="flex items-start gap-2 pt-1 font-medium text-ink">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden /> Never monitored: bathroom interiors, locker rooms, classrooms, offices and other private spaces.
            </li>
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Privacy rules" icon={ShieldCheck}>
          <PrivacySafeguards />
          <ul className="mt-4 space-y-1.5 border-t border-line pt-3 text-[13px] text-ink-2">
            <li>· No cameras in bathrooms, at bathroom entrances or in other private spaces.</li>
            <li>· No facial recognition and no biometric identification.</li>
            <li>· No identifying individual students from anonymous footage, and no guessing from someone&apos;s body or build whether they are a student.</li>
            <li>· Hallway cameras only watch public hallways and stairwells. A person staying in an area is a reason to walk by, not proof of anything.</li>
            <li>· No automatic discipline decisions.</li>
            <li>· Video is never kept, and never leaves the gateway at the school.</li>
            <li>· A real deployment needs school authorization, a privacy review, notice to families and an approved retention policy.</li>
          </ul>
        </Card>
        <HardwareCard simulated={simulated} demo={session.demo} onNavigate={onNavigate} />
      </div>

      {confirmReset && (
        <ResetConfirm
          schoolName={session.schoolName}
          shared={session.mode === "server"}
          onClose={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            actions.reset();
            toast("Demo school reset to its starting state.", "good");
          }}
        />
      )}
    </>
  );
}

/** Real schools: what the cameras and sensors in shared areas say. Never that a place is empty. */
function AreasNow({ onNavigate }: { onNavigate: (v: View) => void }) {
  const areas = useAreas().filter((a) => a.kind !== "bathroom");
  const watched = areas.filter((a) => a.sources > 0);
  return (
    <section className="mt-8" aria-labelledby="now-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="now-h" className="font-display text-lg font-semibold text-ink">
            Shared areas right now
          </h2>
          <p className="text-[13px] text-ink-3">When a camera notices nobody, the answer is &ldquo;unknown&rdquo;. It never proves that a place is empty.</p>
        </div>
        <Button variant="secondary" icon={Cctv} onClick={() => onNavigate("cameras")}>
          Cameras and sensors
        </Button>
      </div>
      {watched.length ? (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {watched.map((a) => (
            <li key={a.id} className="rounded-xl border border-line bg-white p-3" aria-label={a.name}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-ink">{a.name}</div>
                  <div className="text-xs text-ink-3">{FLOOR_LABEL[a.floor]}</div>
                </div>
                <AreaBadge status={a.status} />
              </div>
              <p className="mt-1.5 text-[13px] text-ink-2">
                {a.basis}
                {a.crowded && <strong className="text-warn-ink"> Crowded.</strong>}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={Cctv} title="No shared area is watched" body="That is fine: RealPass works without cameras. An administrator can connect them under Cameras and sensors." />
      )}
      {watched.length > 0 && watched.length < areas.length && <p className="mt-2 text-[13px] text-ink-3">Not watched: {areas.filter((a) => !a.sources).map((a) => a.name).join(", ")}.</p>}
    </section>
  );
}

function HardwareStatus({ reporting }: { reporting: number }) {
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-line bg-canvas px-4 py-3 text-[13px] text-ink-2">
      <Cable className="size-4 text-ink-3" aria-hidden />
      {reporting ? (
        <span>
          <strong className="text-ink">Live anonymous doorway counts</strong> from {reporting} approved {reporting === 1 ? "sensor" : "sensors"}. No video or images are received.
        </span>
      ) : (
        <span>
          <strong className="text-ink">No sensor connected.</strong> Nothing is being monitored. Bathroom availability comes from pass records until an approved doorway counter is connected.
        </span>
      )}
    </div>
  );
}

function TrafficTable({ rows, simulated }: { rows: FacilityView[]; simulated: boolean }) {
  if (!rows.length) return <EmptyState icon={Cable} title="No traffic data" body="Connect an approved doorway counter to see traffic levels here." />;
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="bg-canvas text-left text-[12px] text-ink-3">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">Area</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">In, last 30 min</th>
            {simulated && <th scope="col" className="px-3 py-2 text-right font-medium">Usual</th>}
            <th scope="col" className="px-3 py-2 text-right font-medium">Inside now</th>
            <th scope="col" className="px-3 py-2 font-medium">Traffic</th>
            <th scope="col" className="px-3 py-2 font-medium">Count accuracy</th>
          </tr>
        </thead>
        <tbody>
          {[...rows]
            .sort((a, b) => RANK[b.level] - RANK[a.level] || b.volumeRatio - a.volumeRatio)
            .map((f) => (
              <tr key={f.id} className="border-t border-line">
                <th scope="row" className="px-4 py-2 text-left font-medium text-ink">
                  {getFacility(f.id).name}
                  <span className="block text-[11px] font-normal text-ink-3">{simulated ? getFacility(f.id).sensorId : "Doorway sensor"}</span>
                </th>
                <td className="tabular px-3 py-2 text-right">{f.entriesLast30}</td>
                {simulated && <td className="tabular px-3 py-2 text-right text-ink-3">{Math.max(1, Math.round(f.expectedLast30))}</td>}
                <td className="tabular px-3 py-2 text-right font-semibold">
                  {f.occupancy}/{f.capacity}
                </td>
                <td className="px-3 py-2">
                  <LevelBadge level={f.level} />
                </td>
                <td className="px-3 py-2 text-ink-2">{CONFIDENCE_META[f.confidence.level].label}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

const ALERT_ICON: Partial<Record<OpsAlert["type"], LucideIcon>> = { "pass-discrepancy": Footprints, "hallway-activity": Footprints, "movement-pattern": Activity, "bathroom-activity": TriangleAlert, "area-lingering": Cctv };

type FloorFilter = "all" | `${FloorId}`;

/** Hallway and stairwell cameras with watch areas (administrators of demo schools). */
function WatchAreas({ zones, states, running, limit, inClass }: { zones: WatchZone[]; states: Record<string, ZoneState>; running: boolean; limit: number; inClass: boolean }) {
  const [floor, setFloor] = useState<FloorFilter>("all");
  const shown = zones.filter((z) => floor === "all" || String(z.floor) === floor);
  const floors = [...new Set(zones.map((z) => z.floor))].sort();
  return (
    <section className="mt-8" aria-labelledby="watch-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="watch-h" className="font-display text-lg font-semibold text-ink">
          Hallway and stairwell cameras
        </h2>
        <Badge tone="muted">{zones.length} cameras</Badge>
        <Badge tone="warn">Simulated</Badge>
        {!running && <Badge tone="muted">Paused</Badge>}
      </div>
      <p className="mb-3 max-w-3xl text-[13px] text-ink-3">
        Drawn by RealPass, not video. Each floor has fictional cameras on the main hallway, both stairwells and a quiet back hallway. Each one times how long anonymous figures stay. It can&apos;t tell who anyone is, or whether
        someone is a student, a teacher or a visitor. During class, anyone staying past the limit raises an alert so a staff member can walk by and ask for a pass code.
      </p>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented<FloorFilter>
          label="Show cameras on"
          size="sm"
          value={floor}
          onChange={setFloor}
          options={[{ value: "all", label: "All floors" }, ...floors.map((f) => ({ value: String(f) as FloorFilter, label: FLOOR_LABEL[f] }))]}
        />
        <LingerLimit />
      </div>
      <div className="space-y-6">
        {floors
          .filter((f) => floor === "all" || String(f) === floor)
          .map((f) => {
            const onFloor = shown.filter((z) => z.floor === f);
            const flagged = inClass ? onFloor.filter((z) => lingering(states[z.id], limit).length > 0).length : 0;
            return (
              <div key={f} role="group" aria-label={`${FLOOR_LABEL[f]} cameras`}>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
                  {FLOOR_LABEL[f]} <span className="font-normal text-ink-3">· {onFloor.length} cameras</span>
                  {flagged > 0 && <Badge tone="warn">{flagged} flagged</Badge>}
                </h3>
                <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
                  {onFloor.map((z) => (
                    <WatchPanel key={z.id} zone={z} state={states[z.id]} running={running} limit={limit} inClass={inClass} />
                  ))}
                </div>
              </div>
            );
          })}
      </div>
    </section>
  );
}

function WatchPanel({ zone, state, running, limit, inClass }: { zone: WatchZone; state: ZoneState | undefined; running: boolean; limit: number; inClass: boolean }) {
  const now = useNow();
  const staying = lingering(state, limit).length;
  const flagging = inClass && staying > 0;
  return (
    <article className={cx("overflow-hidden rounded-2xl border bg-white", flagging ? "border-warn/60" : "border-line")} aria-label={`${zone.id} ${zone.name}`}>
      <div className="bg-[#101418]">
        <WatchAreaView zone={zone} state={state} now={now} running={running} limit={limit} flagging={flagging} />
      </div>
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">{zone.name}</h3>
          <span className="text-xs text-ink-3">
            {zone.id} · {zone.kind === "stairwell" ? "Stairwell" : zone.kind === "back-hallway" ? "Back hallway" : "Main hallway"}
          </span>
        </div>
        <dl className="mt-2 grid grid-cols-3 gap-2 text-[13px]">
          <div>
            <dt className="text-[11px] text-ink-3">In view now</dt>
            <dd className="tabular font-semibold text-ink">{inView(state).length}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-ink-3">Came by, 30 min</dt>
            <dd className="tabular font-semibold text-ink">{crossingsLast30(state)}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-ink-3">Staying {limit}+ min</dt>
            <dd className={cx("tabular font-semibold", flagging ? "text-warn-ink" : "text-ink")}>{staying}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-ink-3">
          {flagging
            ? "Flagged for a staff walk-by. A pattern, not a violation."
            : staying > 0
              ? "Not class time, so people gathering here is not flagged."
              : inClass
                ? "Nothing to check right now."
                : "Only checked during class periods."}
        </p>
      </div>
    </article>
  );
}

const LINGER_OPTIONS = [2, 3, 4, 5, 7, 10, 15, 20, 30];

/** How many minutes in a watch area during class counts as staying. Administrators only. */
export function LingerLimit() {
  const { state, actions } = useDemo();
  const toast = useToast();
  const value = lingerMinutes(state.settings);
  if (state.role !== "admin") return null;
  return (
    <label className="flex items-center gap-2 text-[13px] text-ink-2">
      <span className="font-semibold text-ink">Flag after</span>
      <select
        className="h-9 rounded-lg border border-line bg-white px-2 text-[13px] text-ink"
        value={value}
        onChange={(e) => {
          const next = Number(e.target.value);
          actions.updateSettings({ lingerMinutes: next });
          toast(`People staying ${next}+ minutes during class will be flagged.`, "good");
        }}
      >
        {(LINGER_OPTIONS.includes(value) ? LINGER_OPTIONS : [...LINGER_OPTIONS, value].sort((a, b) => a - b)).map((m) => (
          <option key={m} value={m}>
            {m} minutes
          </option>
        ))}
      </select>
      <span>in a watch area during class</span>
    </label>
  );
}

function ReviewCard({ alert: a }: { alert: OpsAlert }) {
  const { actions } = useDemo();
  const toast = useToast();
  const Icon = ALERT_ICON[a.type] ?? BellRing;
  const asked = a.status === "acknowledged";
  const [checking, setChecking] = useState(false);
  return (
    <article className={cx("rounded-2xl border bg-white p-4", a.severity === "warning" ? "border-warn/50" : "border-line")} aria-label={a.title}>
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-warn-bg text-warn-ink">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[15px] font-semibold text-ink">{a.title}</h3>
            <Badge tone="muted">{a.type === "occupancy-unreliable" ? "Count check, not about anyone" : "Pattern, not a violation"}</Badge>
            {a.zoneId && <Badge tone="muted">{a.zoneId}</Badge>}
            {asked && <Badge tone="brand">Staff asked to check</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink">{a.detail}</p>
          {a.why && <p className="mt-1.5 text-[13px] text-ink-3">{a.why}</p>}
          <p className="mt-1.5 text-[11px] text-ink-3">
            Anonymous counts · first seen {formatClock(a.createdAt)}
            {a.updatedAt !== a.createdAt && ` · updated ${formatClock(a.updatedAt)}`}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {!asked && (
          <Button
            icon={MessageSquareShare}
            onClick={() => {
              actions.askStaffToCheck(a.id);
              toast("Asked staff in Teacher Chat to take a look.", "good");
            }}
          >
            Ask staff to check
          </Button>
        )}
        <Button
          variant="secondary"
          icon={CircleCheck}
          onClick={() => {
            actions.alertAction(a.id, "resolve", { note: "Reviewed in Hallway Intelligence" });
            toast("Marked as reviewed.", "info");
          }}
        >
          Mark reviewed
        </Button>
        {(a.type === "area-lingering" || a.type === "pass-discrepancy") && (
          <Button variant="secondary" icon={KeyRound} onClick={() => setChecking(true)}>
            Check a pass code
          </Button>
        )}
      </div>
      {checking && <PassCheckDialog onClose={() => setChecking(false)} />}
    </article>
  );
}

function HardwareCard({ simulated, demo, onNavigate }: { simulated: boolean; demo: boolean; onNavigate: (v: View) => void }) {
  return (
    <Card title="Connect approved hardware" icon={Cable}>
      <p className="text-[13px] text-ink-2">
        RealPass accepts anonymous doorway counts from approved sensors at bathroom entrances: only a bathroom, a direction (in or out) and a time. It never accepts images, video, faces or names.
      </p>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-[13px] text-ink-2">
        <li>Get school approval and complete a privacy review.</li>
        <li>Create a device key for the entrances the sensor covers.</li>
        <li>
          The sensor sends its counts to <code className="rounded bg-canvas px-1 font-mono text-[12px]">POST /api/edge/events</code>, and says that it works to <code className="rounded bg-canvas px-1 font-mono text-[12px]">/api/edge/heartbeat</code>, with its key.
        </li>
      </ol>
      {demo || simulated ? (
        <p className="mt-3 rounded-lg bg-canvas px-3 py-2 text-[13px] text-ink-3">Demo schools use simulated counts only, so device keys can&apos;t be created here. Real schools add them under Cameras and sensors.</p>
      ) : (
        <Button variant="secondary" className="mt-3" icon={Cable} onClick={() => onNavigate("cameras")}>
          Manage devices
        </Button>
      )}
    </Card>
  );
}

function ResetConfirm({ schoolName, shared, onClose, onConfirm }: { schoolName: string; shared: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" onMouseDown={onClose}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="hw-reset-title" className="w-full max-w-md animate-fade-in rounded-2xl bg-white p-6 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <h2 id="hw-reset-title" className="font-display text-lg font-semibold text-ink">
          Reset {schoolName}?
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          Passes, alerts, simulated counts and settings for this demo school go back to their starting state.{shared ? " Everyone using this demo school sees the reset." : ""} Other schools are not affected.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Keep current data
          </Button>
          <Button icon={RotateCcw} onClick={onConfirm}>
            Reset demo school
          </Button>
        </div>
      </div>
    </div>
  );
}
