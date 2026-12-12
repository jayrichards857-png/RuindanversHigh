"use client";

import {
  ArrowRight,
  Bell,
  CircleCheck,
  CircleX,
  Clock3,
  DoorOpen,
  Hourglass,
  LogIn,
  Search,
  ShieldQuestionMark,
  Sparkles,
  TicketPlus,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { FacilityCard, InsightCard, SimulationBanner, useInsights } from "@/components/facility";
import { ActivePassRow, DestinationIcon } from "@/components/passes";
import { Avatar, Badge, Button, Card, EmptyState, FloorDot, LEVEL_META, PageHeader, PassStatusBadge, Segmented, StatTile, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, formatTimer, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs, isOverdue, isUnverified, limitMs, policyFor } from "@/lib/passes";
import { blockAt } from "@/lib/schedule";
import { DESTINATIONS, FACILITY_IDS, SCHOOL, TEACHERS, getDestination, getStudent, getTeacher } from "@/lib/school";
import type { ActivityKind, FloorId, Pass, View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";

/* ------------------------------------------------------------------ */
/* Command center                                                      */
/* ------------------------------------------------------------------ */

export function AdminDashboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const insights = useInsights();
  const block = blockAt(now);

  const active = state.passes.filter((p) => p.status === "active");
  const pending = state.passes.filter((p) => p.status === "pending");
  const overdue = active.filter((p) => isOverdue(p, now, state.settings));
  const studentsOut = new Set(active.map((p) => p.studentId)).size;
  const levels = FACILITY_IDS.map((id) => facilities[id].level);
  const congested = levels.filter((l) => l === "congested").length;
  const busy = levels.filter((l) => l === "busy").length;
  const classroomsPending = new Set(pending.map((p) => p.teacherId)).size;
  const approvedRecently = state.passes.filter((p) => p.startedAt && now - p.startedAt < 10 * 60_000).length;

  return (
    <>
      <PageHeader
        eyebrow={`${SCHOOL.name} · ${block.label} · ${formatClock(now)}`}
        title="Command center"
        description="Digital passes and facility intelligence in one view. Every number updates live as students, teachers and the simulated sensors act."
        actions={
          <>
            <Button variant="secondary" icon={TicketPlus} onClick={() => onNavigate("active-passes")}>
              All passes
            </Button>
            <Button icon={ArrowRight} onClick={() => onNavigate("bathroom-intelligence")}>
              Bathroom Intelligence
            </Button>
          </>
        }
      />

      {/* 5 tiles: one row on wide screens, 3 + 2 on laptops, 2 columns on tablets */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6 xl:grid-cols-5">
        <StatTile className="lg:col-span-2 xl:col-span-1" label="Active passes" value={active.length} icon={DoorOpen} sub={`${approvedRecently} approved in the last 10 min`} />
        <StatTile className="lg:col-span-2 xl:col-span-1" label="Pending requests" value={pending.length} icon={Hourglass} tone="warn" sub={`Across ${classroomsPending} ${classroomsPending === 1 ? "classroom" : "classrooms"}`} />
        <StatTile
          className="lg:col-span-2 xl:col-span-1"
          label="Students authorized out of class"
          value={studentsOut}
          icon={Users}
          tone="navy"
          sub={`${((studentsOut / SCHOOL.enrollment) * 100).toFixed(1)}% of ${SCHOOL.enrollment.toLocaleString()} enrolled`}
        />
        <StatTile className="lg:col-span-3 xl:col-span-1" label="Overdue passes" value={overdue.length} icon={Clock3} tone="crit" emphasis={overdue.length > 0} sub="Past destination time limit" />
        <StatTile
          className="sm:col-span-2 lg:col-span-3 xl:col-span-1"
          label="Congestion alerts"
          value={congested + busy}
          icon={TriangleAlert}
          tone={congested ? "crit" : "warn"}
          emphasis={congested > 0}
          sub={`${congested} congested · ${busy} busy`}
        />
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
            {overdue.slice(0, 4).map((p) => (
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
                  const oa = isOverdue(a, now, state.settings) ? 1 : 0;
                  const ob = isOverdue(b, now, state.settings) ? 1 : 0;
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
    </>
  );
}

function OverdueAlert({ pass }: { pass: Pass }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const s = getStudent(pass.studentId);
  const over = elapsedMs(pass, now) - limitMs(pass, state.settings);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-crit/30 bg-crit-bg/50 p-3">
      <Clock3 className="size-5 shrink-0 text-crit-ink" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-semibold text-ink">
          {s.firstName} {s.lastName} · {formatMinutes(over / 60_000)} overdue
        </div>
        <div className="text-[13px] text-ink-2">
          {getDestination(pass.destinationId).name} · from {getTeacher(pass.teacherId).displayName}, {getTeacher(pass.teacherId).room}
        </div>
      </div>
      <Button size="sm" variant="secondary" icon={LogIn} onClick={() => actions.endPass(pass.id)}>
        End pass
      </Button>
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
                  const max = policyFor(state.settings, d.id).maxConcurrent;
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
  const { state, actions } = useDemo();
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("active");
  const [floor, setFloor] = useState<"all" | "1" | "2" | "3">("all");
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const today = state.passes.filter((p) => isSameDay(p.requestedAt, now));
    return {
      active: state.passes.filter((p) => p.status === "active"),
      pending: state.passes.filter((p) => p.status === "pending"),
      overdue: state.passes.filter((p) => isOverdue(p, now, state.settings)),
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
      <PageHeader title="Active Passes" eyebrow={SCHOOL.name} description="Every pass in the building. Filters apply to the table below." />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="overflow-x-auto">
          <Segmented<Filter>
            label="Pass status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "active", label: `Active (${groups.active.length})` },
              { value: "pending", label: `Pending (${groups.pending.length})` },
              { value: "overdue", label: `Overdue (${groups.overdue.length})` },
              { value: "unverified", label: `Unverified (${groups.unverified.length})` },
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
            <table className="w-full min-w-[860px] border-collapse text-sm">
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
                            <div className="font-semibold text-ink">
                              {s.firstName} {s.lastName}
                            </div>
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
                            <span className="text-ink-3"> / {policyFor(state.settings, d.id).timeLimitMin}:00</span>
                          </span>
                        ) : (
                          <span className="text-ink-3">waiting {formatTimer(now - p.requestedAt)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <PassStatusBadge status={status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          {p.status === "active" && (
                            <Button size="sm" variant="secondary" icon={LogIn} onClick={() => actions.endPass(p.id)}>
                              End pass
                            </Button>
                          )}
                          {p.status === "pending" && (
                            <>
                              <Button size="sm" variant="danger" onClick={() => actions.deny(p.id, "Denied by an administrator")}>
                                Deny
                              </Button>
                              <Button size="sm" variant="success" onClick={() => actions.approve(p.id)}>
                                Approve
                              </Button>
                            </>
                          )}
                          {isUnverified(p) && (
                            <Button size="sm" variant="secondary" icon={ShieldQuestionMark} onClick={() => actions.verify(p.id)}>
                              Confirm return
                            </Button>
                          )}
                          {p.status === "returned" && p.returnVerified !== false && (
                            <span className="text-xs text-ink-3">Out {formatMinutes(elapsedMs(p, now) / 60_000)}</span>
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
