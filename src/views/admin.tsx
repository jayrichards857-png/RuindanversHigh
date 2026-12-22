"use client";

import { ArrowRight, CircleCheck, Hourglass, KeyRound, Search, Timer, Toilet, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { AttentionCard, needsAttention } from "@/components/attention";
import { EmptyBoard, Greeting, KindFilter, PassTile, RequestTile, TileGrid } from "@/components/board";
import { useInspector } from "@/components/inspector";
import { OpsStatusBadge, PassActions } from "@/components/pass-actions";
import { PassCheckDialog } from "@/components/pass-check";
import { NamesNotKept } from "@/components/passes";
import { Avatar, Button, Card, EmptyState, FloorDot, PageHeader, PassStatusBadge, Segmented, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatTimer, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs, isUnverified } from "@/lib/passes";
import { operationalStatus, passLimitMin } from "@/lib/policy";
import { BATHROOM_IDS, FLOORS, PERSONA, floorShort, getDestination, getStudent, getTeacher } from "@/lib/school";
import type { DestinationKind, Pass, View } from "@/lib/types";
import { SetupList } from "@/components/setup-list";
import { useDemo, useFacilities, useNow, useSession } from "@/state/demo";

const isLate = (p: Pass, now: number, s: Parameters<typeof operationalStatus>[2]) => {
  const st = operationalStatus(p, now, s);
  return st === "overdue" || st === "unresolved";
};

/* ------------------------------------------------------------------ */
/* Home: understand the school in ten seconds                          */
/* ------------------------------------------------------------------ */

function Metric({ label, value, sub, icon: Icon, tone, onClick }: { label: string; value: React.ReactNode; sub: string; icon: typeof Users; tone: "brand" | "crit" | "warn" | "good"; onClick: () => void }) {
  const toneCls = { brand: "bg-brand-50 text-brand-600", crit: "bg-crit-bg text-crit-ink", warn: "bg-warn-bg text-warn-ink", good: "bg-good-bg text-good-ink" }[tone];
  return (
    <button type="button" onClick={onClick} className="group min-w-0 rounded-2xl border border-line bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,37,79,0.05)] transition-colors hover:border-brand-300 sm:p-5">
      <span className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-ink-2">{label}</span>
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg", toneCls)}>
          <Icon className="size-4" aria-hidden />
        </span>
      </span>
      <span className="tabular mt-2 block font-display text-[34px] font-bold leading-none text-navy-900">{value}</span>
      <span className="mt-2 block truncate text-xs text-ink-3">{sub}</span>
    </button>
  );
}

export function AdminDashboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const session = useSession();
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const active = state.passes.filter((p) => p.status === "active");
  const late = active.filter((p) => isLate(p, now, state.settings));
  const bathroomPasses = active.filter((p) => getDestination(p.destinationId).kind === "bathroom");
  const busy = BATHROOM_IDS.filter((id) => facilities[id].level !== "normal");
  const attention = needsAttention(state);
  const shown = attention.slice(0, 4);

  return (
    <div className="mx-auto max-w-5xl">
      <Greeting name={PERSONA.admin.short} line={state.settings.general.schoolName} punctuation="." />

      <SetupList onNavigate={onNavigate} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Students out of class" value={active.length} sub={`From ${new Set(active.map((p) => p.teacherId)).size} classrooms`} icon={Users} tone="brand" onClick={() => onNavigate("active-passes")} />
        <Metric label="Overdue passes" value={late.length} sub={late.length ? "Teachers have been notified" : "Everyone is within limits"} icon={Timer} tone={late.length ? "crit" : "good"} onClick={() => onNavigate("active-passes")} />
        <Metric label="Active bathroom passes" value={bathroomPasses.length} sub={`Across ${BATHROOM_IDS.length} bathrooms`} icon={Toilet} tone="brand" onClick={() => onNavigate("bathroom-intelligence")} />
        <Metric
          label="Busy bathrooms"
          value={
            <>
              {busy.length}
              <span className="text-lg font-semibold text-ink-3"> of {BATHROOM_IDS.length}</span>
            </>
          }
          sub={busy.length ? busy.map((id) => getDestination(id).shortName).join(", ") : "All running normally"}
          icon={Hourglass}
          tone={busy.length ? "warn" : "good"}
          onClick={() => onNavigate("bathroom-intelligence")}
        />
      </div>

      <section aria-label="Needs attention" className="mt-8">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-ink">Needs attention</h2>
            <p className="text-[13px] text-ink-3">{session.demo ? "RealPass AI watches pass records and anonymous counts in the background (simulated)." : "RealPass checks pass records, and anonymous counts where a doorway counter is connected, against fixed rules."}</p>
          </div>
          {attention.length > shown.length && (
            <button type="button" onClick={() => onNavigate("alerts")} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
              See all {attention.length} <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
        </div>
        {shown.length ? (
          <div className="space-y-3">
            {shown.map((a) => (
              <AttentionCard key={a.id} alert={a} />
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-white p-5">
            <span className="grid size-10 place-items-center rounded-xl bg-good-bg text-good-ink">
              <CircleCheck className="size-5" aria-hidden />
            </span>
            <div>
              <p className="font-semibold text-ink">All clear</p>
              <p className="text-sm text-ink-3">Nothing needs a person right now. New items appear here automatically.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Passes                                                              */
/* ------------------------------------------------------------------ */

type Filter = "active" | "pending" | "overdue" | "unverified" | "completed";

export function AdminPassesView() {
  const [checking, setChecking] = useState(false);
  const { state } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const [filter, setFilter] = useState<Filter>("active");
  const [floor, setFloor] = useState("all");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<DestinationKind | "all">("all");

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
    .filter((p) => p.studentId)
    .filter((p) => floor === "all" || String(getDestination(p.destinationId).floor) === floor)
    .filter((p) => {
      if (!q) return true;
      const s = getStudent(p.studentId);
      return `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) || getTeacher(p.teacherId).name.toLowerCase().includes(q);
    })
    .sort((a, b) => (filter === "completed" ? (b.endedAt ?? 0) - (a.endedAt ?? 0) : (a.startedAt ?? a.requestedAt) - (b.startedAt ?? b.requestedAt)));

  return (
    <>
      <PageHeader
        title="Passes"
        description="Everyone out of class right now. Tap a student to see who approved the pass, where they went, when it started and how long it should last."
        actions={
          <Button variant="secondary" icon={KeyRound} onClick={() => setChecking(true)}>
            Check a pass code
          </Button>
        }
      />
      {checking && <PassCheckDialog onClose={() => setChecking(false)} />}

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="overflow-x-auto">
          <Segmented<Filter>
            label="Pass status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "active", label: `Out now (${groups.active.length})` },
              { value: "pending", label: `Waiting (${groups.pending.length})` },
              { value: "overdue", label: `Overdue (${groups.overdue.length})` },
              { value: "unverified", label: `Returns to confirm (${groups.unverified.length})` },
              { value: "completed", label: `Completed today (${groups.completed.length})` },
            ]}
          />
        </div>
        <Segmented
          label="Destination floor"
          value={floor}
          onChange={setFloor}
          options={[
            { value: "all", label: "All floors" },
            ...FLOORS.map((f) => ({ value: String(f.number), label: floorShort(f.number) })),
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

      {(filter === "active" || filter === "pending") && !q ? (
        <PassBoard filter={filter} kind={kind} setKind={setKind} floor={floor} />
      ) : (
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
        {filter === "completed" && <NamesNotKept n={groups.completed.filter((p) => !p.studentId).length} className="border-t border-line px-4 py-3" />}
      </Card>
      )}
    </>
  );
}

function PassBoard({ filter, kind, setKind, floor }: { filter: "active" | "pending"; kind: DestinationKind | "all"; setKind: (k: DestinationKind | "all") => void; floor: string }) {
  const { state } = useDemo();
  const now = useNow();
  const all = state.passes
    .filter((p) => p.status === filter && (floor === "all" || String(getDestination(p.destinationId).floor) === floor))
    .sort((a, b) => (isLate(b, now, state.settings) ? 1 : 0) - (isLate(a, now, state.settings) ? 1 : 0) || (a.startedAt ?? a.requestedAt) - (b.startedAt ?? b.requestedAt));
  const counts: Partial<Record<DestinationKind | "all", number>> = { all: all.length };
  for (const p of all) {
    const k = getDestination(p.destinationId).kind;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  const shown = kind === "all" ? all : all.filter((p) => getDestination(p.destinationId).kind === kind);
  return (
    <section aria-label={filter === "active" ? "Students out of class" : "Requests waiting for approval"}>
      <div className="mb-3">
        <KindFilter value={kind} onChange={setKind} counts={counts} />
      </div>
      {shown.length ? (
        filter === "active" ? (
          <TileGrid>
            {shown.map((p) => (
              <PassTile key={p.id} pass={p} showTeacher />
            ))}
          </TileGrid>
        ) : (
          <TileGrid wide>
            {shown.map((p) => (
              <RequestTile key={p.id} pass={p} showTeacher />
            ))}
          </TileGrid>
        )
      ) : (
        <EmptyBoard icon={Users} title={filter === "active" ? "No students out here" : "No requests waiting"} body={filter === "active" ? "Approved passes appear here with a live timer." : "New requests appear here as they come in."} />
      )}
    </section>
  );
}
