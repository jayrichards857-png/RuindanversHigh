"use client";

import {
  ArrowRight,
  Bell,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleX,
  Clock3,
  FileClock,
  Hourglass,
  LogIn,
  Search,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Sparkline } from "@/components/charts";
import { DestinationCapacity, FacilityCard, InsightCard, SimulationBanner, useInsights } from "@/components/facility";
import { useInspector } from "@/components/inspector";
import { OpsStatusBadge, PassActions } from "@/components/pass-actions";
import { ActivePassRow, DestinationIcon } from "@/components/passes";
import { Avatar, Badge, Button, Card, EmptyState, FloorDot, LEVEL_META, LevelBadge, PageHeader, PassStatusBadge, Segmented, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, formatTimer, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs, isUnverified, limitMs } from "@/lib/passes";
import { operationalStatus, passLimitMin } from "@/lib/policy";
import { firstBell } from "@/lib/schedule";
import { DESTINATIONS, FACILITY_IDS, FLOOR_LABEL, PERSONA, TEACHERS, getDestination, getStudent, getTeacher } from "@/lib/school";
import type { ActivityKind, DestinationKind, FloorId, Pass, View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { EmptyBoard, Greeting, KindFilter, PassTile, RequestTile, SectionTitle, TileGrid } from "@/components/board";

const isLate = (p: Pass, now: number, s: Parameters<typeof operationalStatus>[2]) => {
  const st = operationalStatus(p, now, s);
  return st === "overdue" || st === "unresolved";
};

/* ------------------------------------------------------------------ */
/* Command center                                                      */
/* ------------------------------------------------------------------ */

function Count({ label, value, sub, color, onClick }: { label: string; value: React.ReactNode; sub?: string; color: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
        <span className="size-2.5 rounded-full" style={{ background: color }} aria-hidden />
        {label}
      </span>
      <span className="tabular mt-1 block font-display text-[30px] font-bold leading-none text-navy-900">{value}</span>
      {sub && <span className="mt-1.5 block truncate text-xs text-ink-3">{sub}</span>}
    </>
  );
  const cls = "min-w-0 rounded-2xl border border-line bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,37,79,0.05)]";
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(cls, "transition-colors hover:border-brand-300")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function AdminDashboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const [kind, setKind] = useState<DestinationKind | "all">("all");
  const [details, setDetails] = useState(false);
  const active = state.passes
    .filter((p) => p.status === "active")
    .sort((a, b) => {
      const la = isLate(a, now, state.settings) ? 1 : 0;
      const lb = isLate(b, now, state.settings) ? 1 : 0;
      return lb - la || (a.startedAt ?? 0) - (b.startedAt ?? 0);
    });
  const pending = state.passes.filter((p) => p.status === "pending").sort((a, b) => a.requestedAt - b.requestedAt);
  const late = active.filter((p) => isLate(p, now, state.settings));
  const shown = kind === "all" ? active : active.filter((p) => getDestination(p.destinationId).kind === kind);
  const counts: Partial<Record<DestinationKind | "all", number>> = { all: active.length };
  for (const p of active) {
    const k = getDestination(p.destinationId).kind;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  const occ = FACILITY_IDS.reduce((a, id) => a + facilities[id].occupancy, 0);
  const cap = FACILITY_IDS.reduce((a, id) => a + facilities[id].capacity, 0);
  const openAlerts = state.alerts.filter((a) => a.status === "open" && (a.scope === "admin" || a.type === "pass-unresolved"));
  const lastName = PERSONA.admin.name.split(" ").slice(-1)[0];

  return (
    <>
      <Greeting
        name={`Dr. ${lastName}`}
        line={`${state.settings.general.schoolName} · ${active.length} ${active.length === 1 ? "student" : "students"} out of class right now`}
        actions={
          openAlerts.length > 0 && (
            <Button variant="danger" icon={TriangleAlert} onClick={() => onNavigate("alerts")}>
              {openAlerts.length} open {openAlerts.length === 1 ? "alert" : "alerts"}
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Count label="Out of class" value={active.length} sub={`${new Set(active.map((p) => p.teacherId)).size} classrooms`} color="#2563eb" onClick={() => onNavigate("active-passes")} />
        <Count label="Waiting for approval" value={pending.length} sub={pending.length ? "Teachers are notified" : "Nothing waiting"} color="#fbb315" />
        <Count label="Over time" value={late.length} sub={late.length ? "Teachers asked to check in" : "Everyone within limits"} color="#c42a2a" onClick={() => onNavigate("active-passes")} />
        <Count label="In bathrooms (estimate)" value={`${occ} / ${cap}`} sub="Anonymous counts, simulated" color="#0b7d55" onClick={() => onNavigate("bathroom-intelligence")} />
      </div>

      <section aria-label="Students out of class">
        <SectionTitle count={active.length}>Out of class</SectionTitle>
        <div className="mb-3">
          <KindFilter value={kind} onChange={setKind} counts={counts} />
        </div>
        {shown.length ? (
          <TileGrid>
            {shown.map((p) => (
              <PassTile key={p.id} pass={p} showTeacher />
            ))}
          </TileGrid>
        ) : (
          <EmptyBoard icon={Users} title={kind === "all" ? "No students are out of class" : "Nobody is out to this destination"} body="Approved passes appear here with a live timer." />
        )}
      </section>

      {pending.length > 0 && (
        <section aria-label="Requests waiting for approval">
          <SectionTitle count={pending.length}>Waiting for approval</SectionTitle>
          <TileGrid wide>
            {pending.map((p) => (
              <RequestTile key={p.id} pass={p} showTeacher />
            ))}
          </TileGrid>
        </section>
      )}

      <div className="mt-10 border-t border-line pt-6">
        <Button variant="secondary" icon={details ? ChevronUp : ChevronDown} onClick={() => setDetails((d) => !d)} aria-expanded={details}>
          {details ? "Hide building details" : "Show building details"}
        </Button>
        <p className="mt-2 text-[13px] text-ink-3">Alerts, floor status, trends, bathroom monitors, activity and recent staff actions.</p>
        {details && (
          <div className="mt-6">
            <CommandCenterDetails onNavigate={onNavigate} />
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Command center details                                              */
/* ------------------------------------------------------------------ */

function CommandCenterDetails({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const insights = useInsights();
  const active = state.passes.filter((p) => p.status === "active");
  const overdue = active.filter((p) => isLate(p, now, state.settings));
  const openAlerts = state.alerts.filter((a) => a.status !== "resolved" && (a.scope === "admin" || a.type === "pass-unresolved"));
  const adminActions = state.audit.filter((e) => e.actorRole !== "System").slice(0, 6);

  return (
    <>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Open alerts" subtitle="Escalations, closures and system warnings" action={<Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => onNavigate("alerts")}>Alert center</Button>}>
          {openAlerts.length ? (
            <ul className="space-y-2">
              {openAlerts.slice(0, 5).map((a) => (
                <li key={a.id} className="flex items-start gap-2.5 rounded-xl border border-line p-2.5">
                  <ShieldAlert className={cx("mt-0.5 size-4 shrink-0", a.severity === "critical" ? "text-crit-ink" : a.severity === "warning" ? "text-warn-ink" : "text-brand-600")} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold text-ink">{a.title}</div>
                    <div className="text-xs text-ink-3">
                      {a.status === "acknowledged" ? `Acknowledged${a.assignee ? ` · ${a.assignee}` : ""}` : "Open"} · {formatRelative(a.updatedAt, now)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-sm text-ink-2">
              <CircleCheck className="size-4 text-good-ink" aria-hidden /> No open alerts.
            </p>
          )}
        </Card>
        <Card title="Floor status" subtitle="Bathrooms, passes and closures per floor" action={<Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => onNavigate("building")}>Building</Button>}>
          <FloorStatus />
        </Card>
        <Card title="Movement trend" subtitle="Passes started per 30 minutes today">
          <TodayTrend />
        </Card>
      </div>

      <section className="mt-8" aria-labelledby="bathroom-monitoring">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="bathroom-monitoring" className="font-display text-lg font-semibold text-ink">
              Bathroom monitoring
            </h2>
            <p className="text-[13px] text-ink-3">Estimated occupancy from anonymous entrance-zone counts, by floor.</p>
          </div>
          <SimulationBanner compact />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {FACILITY_IDS.map((id) => (
            <FacilityCard key={id} id={id} />
          ))}
        </div>
      </section>

      <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card title="School-wide movement" subtitle="Authorized passes by floor: where students are coming from and going to">
          <MovementMap />
        </Card>
        <Card title="Alerts & insights" subtitle="Facility patterns and passes that need follow-up" action={<Badge tone="navy" icon={Bell}>{insights.filter((i) => i.severity !== "info").length + overdue.length}</Badge>}>
          <div className="space-y-3">
            {insights.slice(0, 2).map((i) => (
              <InsightCard key={i.id} insight={i} />
            ))}
            {overdue.slice(0, 3).map((p) => (
              <OverdueAlert key={p.id} pass={p} />
            ))}
            {!overdue.length && (
              <div className="flex items-center gap-2 rounded-xl border border-line p-3 text-sm text-ink-2">
                <CircleCheck className="size-4 text-good-ink" aria-hidden /> No overdue passes right now.
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card
          title="Active passes"
          subtitle={`${active.length} students out right now · overdue first, then newest`}
          action={
            <Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => onNavigate("active-passes")}>
              View all
            </Button>
          }
        >
          {active.length ? (
            <div className="space-y-2.5">
              {[...active]
                .sort((a, b) => {
                  const oa = isLate(a, now, state.settings) ? 1 : 0;
                  const ob = isLate(b, now, state.settings) ? 1 : 0;
                  return ob - oa || (b.startedAt ?? 0) - (a.startedAt ?? 0);
                })
                .slice(0, 6)
                .map((p) => (
                  <ActivePassRow key={p.id} pass={p} showTeacher />
                ))}
            </div>
          ) : (
            <EmptyState icon={Users} title="No students are out of class" />
          )}
        </Card>
        <Card title="Recent activity" subtitle="Requests, approvals, returns and facility events">
          <ActivityFeed limit={10} />
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Destination availability" subtitle="Simultaneous passes against each destination's limit">
          <DestinationCapacity />
        </Card>
        <Card title="Recent staff actions" subtitle="From the audit log" action={<Button size="sm" variant="ghost" icon={FileClock} onClick={() => onNavigate("audit-log")}>Audit log</Button>}>
          {adminActions.length ? (
            <ul className="divide-y divide-line">
              {adminActions.map((e) => (
                <li key={e.id} className="py-2 text-[13px]">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-semibold text-ink">{e.target}</span>
                    <span className="tabular text-xs text-ink-3">{formatClock(e.at)}</span>
                  </div>
                  <div className="text-ink-2">
                    {e.action.replace(".", " · ")} by {e.actor}
                    {e.prev && e.next ? ` · ${e.prev} → ${e.next}` : e.next ? ` · ${e.next}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">No staff actions yet.</p>
          )}
        </Card>
      </div>
    </>
  );
}

function FloorStatus() {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  return (
    <ul className="space-y-3">
      {([1, 2, 3] as FloorId[]).map((floor) => {
        const dests = DESTINATIONS.filter((d) => d.floor === floor);
        const bath = dests.find((d) => d.facilityId);
        const f = bath?.facilityId ? facilities[bath.facilityId] : undefined;
        const out = state.passes.filter((p) => p.status === "active" && getDestination(p.destinationId).floor === floor).length;
        const closed = dests.filter((d) => state.settings.policies[d.id]?.status !== "available");
        const late = state.passes.filter((p) => p.status === "active" && getDestination(p.destinationId).floor === floor && isLate(p, now, state.settings)).length;
        return (
          <li key={floor} className="rounded-xl border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                <FloorDot floor={floor} /> {FLOOR_LABEL[floor]}
              </span>
              {f && <LevelBadge level={f.level} />}
            </div>
            <div className="mt-1 text-xs text-ink-3">
              {out} active {out === 1 ? "pass" : "passes"} to this floor{late ? ` · ${late} overdue` : ""}
              {f ? ` · bathroom ~${f.occupancy}/${f.capacity}` : ""}
            </div>
            {closed.length > 0 && <div className="mt-1 text-xs font-semibold text-crit-ink">{closed.map((d) => `${d.shortName} ${state.settings.policies[d.id].status}`).join(" · ")}</div>}
          </li>
        );
      })}
    </ul>
  );
}

function TodayTrend() {
  const { state } = useDemo();
  const now = useNow();
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const start = midnight + firstBell() * 60_000;
  const slots: number[] = [];
  for (let t = start; t <= now; t += 30 * 60_000) slots.push(t);
  const values = slots.map((t) => state.passes.filter((p) => p.startedAt && p.startedAt >= t && p.startedAt < t + 30 * 60_000).length);
  const total = values.reduce((a, b) => a + b, 0);
  const peakIdx = values.indexOf(Math.max(0, ...values));
  if (values.length < 2) return <p className="text-sm text-ink-3">Not enough of the day has passed yet.</p>;
  return (
    <div>
      <Sparkline values={values} color="#1a3366" height={70} ariaLabel={`Passes started per 30 minutes today: ${values.join(", ")}`} />
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-ink-3">
        <span>{total} passes since {formatClock(start)}</span>
        <span>
          Busiest: {formatClock(slots[peakIdx])} ({values[peakIdx]})
        </span>
      </div>
    </div>
  );
}

function OverdueAlert({ pass }: { pass: Pass }) {
  const { state } = useDemo();
  const now = useNow();
  const s = getStudent(pass.studentId);
  const over = elapsedMs(pass, now) - limitMs(pass, state.settings);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-crit/30 bg-crit-bg/50 p-3">
      <Clock3 className="size-5 shrink-0 text-crit-ink" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-semibold text-ink">
          {s.firstName} {s.lastName} · {formatMinutes(over / 60_000)} past the limit
        </div>
        <div className="text-[13px] text-ink-2">
          {getDestination(pass.destinationId).name} · from {getTeacher(pass.teacherId).displayName}, {getTeacher(pass.teacherId).room}
        </div>
      </div>
      <OpsStatusBadge pass={pass} />
      <div className="w-full">
        <PassActions pass={pass} showDetails />
      </div>
    </div>
  );
}

function MovementMap() {
  const { state } = useDemo();
  const facilities = useFacilities();
  const active = state.passes.filter((p) => p.status === "active");
  const floors: FloorId[] = [3, 2, 1];
  const crossFloor = active.filter((p) => getTeacher(p.teacherId).floor !== getDestination(p.destinationId).floor).length;
  return (
    <div>
      <div className="relative overflow-hidden rounded-xl border border-line">
        {floors.map((f) => {
          const fromHere = active.filter((p) => getTeacher(p.teacherId).floor === f).length;
          const rooms = TEACHERS.filter((t) => t.floor === f).length;
          return (
            <div key={f} className="flex flex-wrap items-stretch border-b border-line last:border-0 sm:flex-nowrap">
              <div className="flex w-full shrink-0 items-center gap-3 bg-navy-900 px-4 py-3 text-white sm:w-44">
                <span className="font-display text-2xl font-bold">{f}</span>
                <div className="text-xs leading-tight">
                  <div className="font-semibold">Floor {f}</div>
                  <div className="text-navy-300">
                    {fromHere} out from {rooms} rooms
                  </div>
                </div>
              </div>
              <div className="flex flex-1 flex-wrap items-center gap-2 bg-white p-3">
                {DESTINATIONS.filter((d) => d.floor === f).map((d) => {
                  const n = active.filter((p) => p.destinationId === d.id).length;
                  const max = state.settings.policies[d.id].maxConcurrent;
                  const level = d.facilityId ? facilities[d.facilityId].level : null;
                  const lm = level ? LEVEL_META[level] : null;
                  return (
                    <div
                      key={d.id}
                      className={cx(
                        "flex min-w-[150px] flex-1 items-center gap-2.5 rounded-lg border px-3 py-2",
                        level === "congested" ? "border-crit/40 bg-crit-bg/40" : level === "busy" ? "border-warn/60 bg-warn-bg/40" : "border-line bg-canvas/60",
                      )}
                    >
                      <DestinationIcon id={d.id} className="size-4 shrink-0 text-ink-2" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold text-ink">{d.shortName}</div>
                        <div className="flex items-center gap-1 text-[11px] text-ink-3">
                          {lm && <lm.icon className="size-3" aria-hidden />}
                          {lm ? lm.label : `${max} pass limit`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular text-lg font-bold leading-none text-ink">{n}</div>
                        <div className="text-[10px] text-ink-3">passes</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-3">
        <span>
          <span className="tabular font-semibold text-ink">{active.length}</span> active passes
        </span>
        <span>
          <span className="tabular font-semibold text-ink">{crossFloor}</span> crossing floors
        </span>
        <span>Facility status is a separate, anonymous signal; it is never matched to passes.</span>
      </div>
    </div>
  );
}

const ACTIVITY_ICON: Record<ActivityKind, { icon: LucideIcon; tone: string }> = {
  requested: { icon: Hourglass, tone: "bg-warn-bg text-warn-ink" },
  approved: { icon: CircleCheck, tone: "bg-good-bg text-good-ink" },
  denied: { icon: CircleX, tone: "bg-crit-bg text-crit-ink" },
  expired: { icon: Clock3, tone: "bg-canvas text-ink-3" },
  cancelled: { icon: CircleX, tone: "bg-canvas text-ink-3" },
  returned: { icon: LogIn, tone: "bg-brand-50 text-brand-600" },
  ended: { icon: LogIn, tone: "bg-brand-50 text-brand-600" },
  verified: { icon: CircleCheck, tone: "bg-good-bg text-good-ink" },
  overdue: { icon: Clock3, tone: "bg-crit-bg text-crit-ink" },
  facility: { icon: Sparkles, tone: "bg-navy-800 text-white" },
  admin: { icon: FileClock, tone: "bg-brand-50 text-brand-700" },
  escalation: { icon: ShieldAlert, tone: "bg-warn-bg text-warn-ink" },
};

export function ActivityFeed({ limit = 10 }: { limit?: number }) {
  const { state } = useDemo();
  const now = useNow();
  const items = state.activity.filter((a) => a.at <= now).slice(0, limit);
  return (
    <ol className="relative space-y-3">
      {items.map((a) => {
        const m = ACTIVITY_ICON[a.kind];
        return (
          <li key={a.id} className="flex animate-fade-in items-start gap-3">
            <span className={cx("grid size-7 shrink-0 place-items-center rounded-full", m.tone)}>
              <m.icon className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-ink">{a.text}</p>
              <p className="tabular text-xs text-ink-3">
                {formatClock(a.at)} · {formatRelative(a.at, now)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* Admin: all passes                                                   */
/* ------------------------------------------------------------------ */

type Filter = "active" | "pending" | "overdue" | "unverified" | "completed";

export function AdminPassesView() {
  const { state } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const [filter, setFilter] = useState<Filter>("active");
  const [floor, setFloor] = useState<"all" | "1" | "2" | "3">("all");
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const today = state.passes.filter((p) => isSameDay(p.requestedAt, now));
    return {
      active: state.passes.filter((p) => p.status === "active"),
      pending: state.passes.filter((p) => p.status === "pending"),
      overdue: state.passes.filter((p) => isLate(p, now, state.settings)),
      unverified: state.passes.filter(isUnverified),
      completed: today.filter((p) => p.status === "returned" && p.returnVerified !== false),
    };
  }, [state.passes, state.settings, now]);

  const q = query.trim().toLowerCase();
  const rows = groups[filter]
    .filter((p) => floor === "all" || String(getDestination(p.destinationId).floor) === floor)
    .filter((p) => {
      if (!q) return true;
      const s = getStudent(p.studentId);
      return `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) || getTeacher(p.teacherId).name.toLowerCase().includes(q);
    })
    .sort((a, b) => (filter === "completed" ? (b.endedAt ?? 0) - (a.endedAt ?? 0) : (a.startedAt ?? a.requestedAt) - (b.startedAt ?? b.requestedAt)));

  return (
    <>
      <PageHeader title="Active Passes" eyebrow={state.settings.general.schoolName} description="Every pass in the building. Select a student for the full pass timeline and the rules that apply." />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="overflow-x-auto">
          <Segmented<Filter>
            label="Pass status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "active", label: `Active (${groups.active.length})` },
              { value: "pending", label: `Pending (${groups.pending.length})` },
              { value: "overdue", label: `Overdue or unresolved (${groups.overdue.length})` },
              { value: "unverified", label: `Awaiting confirmation (${groups.unverified.length})` },
              { value: "completed", label: `Completed today (${groups.completed.length})` },
            ]}
          />
        </div>
        <Segmented<"all" | "1" | "2" | "3">
          label="Destination floor"
          value={floor}
          onChange={setFloor}
          options={[
            { value: "all", label: "All floors" },
            { value: "1", label: "Floor 1" },
            { value: "2", label: "Floor 2" },
            { value: "3", label: "Floor 3" },
          ]}
        />
        <label className="relative ml-auto w-full sm:w-64">
          <span className="sr-only">Search students or teachers</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search student or teacher"
            className="h-10 w-full rounded-lg border border-line-strong bg-white pl-9 pr-3 text-base text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
          />
        </label>
      </div>

      <Card bodyClassName="p-0" className="overflow-hidden">
        {rows.length ? (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[980px] border-collapse text-sm">
              <thead className="bg-canvas text-left text-xs text-ink-2">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Student</th>
                  <th scope="col" className="px-4 py-3 font-semibold">From</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Destination</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{filter === "pending" ? "Requested" : "Started"}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Pass time</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const s = getStudent(p.studentId);
                  const t = getTeacher(p.teacherId);
                  const d = getDestination(p.destinationId);
                  const status = displayStatus(p, now, state.settings);
                  return (
                    <tr key={p.id} className={cx("border-t border-line", status === "overdue" && "bg-crit-bg/30")}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar first={s.firstName} last={s.lastName} size="sm" />
                          <div>
                            <button type="button" onClick={() => inspector.open({ kind: "pass", id: p.id })} className="font-semibold text-ink hover:text-brand-700 hover:underline">
                              {s.firstName} {s.lastName}
                            </button>
                            <div className="text-xs text-ink-3">Grade {s.grade}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-ink-2">
                        <div>{t.displayName}</div>
                        <div className="text-xs text-ink-3">{t.room}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-ink">
                          <FloorDot floor={d.floor} />
                          {d.name}
                        </div>
                        <div className="text-xs text-ink-3">{p.reason}</div>
                      </td>
                      <td className="tabular px-4 py-3 text-ink-2">{formatClock(filter === "pending" ? p.requestedAt : p.startedAt ?? p.requestedAt)}</td>
                      <td className="tabular px-4 py-3 text-right">
                        {p.startedAt ? (
                          <span className={status === "overdue" ? "font-semibold text-crit-ink" : "text-ink"}>
                            {formatTimer(elapsedMs(p, now))}
                            <span className="text-ink-3"> / {passLimitMin(p, state.settings)}:00</span>
                          </span>
                        ) : (
                          <span className="text-ink-3">waiting {formatTimer(now - p.requestedAt)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <PassStatusBadge status={status} />
                          {p.status === "active" && operationalStatus(p, now, state.settings) !== "active" && <OpsStatusBadge pass={p} />}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end">
                          {p.status === "returned" && p.returnVerified !== false ? (
                            <span className="text-xs text-ink-3">Out {formatMinutes(elapsedMs(p, now) / 60_000)}</span>
                          ) : (
                            <PassActions pass={p} />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6">
            <EmptyState icon={Search} title="No passes match these filters" body="Try another status, floor or search term." />
          </div>
        )}
      </Card>
    </>
  );
}
