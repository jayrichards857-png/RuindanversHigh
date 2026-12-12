"use client";

import { CircleCheck, Clock3, DoorOpen, Hourglass, Inbox, LogIn, ShieldQuestionMark, Users } from "lucide-react";
import { useState } from "react";
import { DestinationCapacity } from "@/components/facility";
import { ActivePassRow, PassHistoryTable, RequestCard } from "@/components/passes";
import { Avatar, Badge, Button, Card, EmptyState, PageHeader, PassStatusBadge, Segmented, StatTile } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs, isOverdue, isUnverified, limitMs } from "@/lib/passes";
import { blockAt } from "@/lib/schedule";
import { PERSONA, STUDENTS, getDestination, getTeacher } from "@/lib/school";
import type { Pass, View } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";

function useClass() {
  const { state } = useDemo();
  const now = useNow();
  const teacher = getTeacher(PERSONA.teacherId);
  const roster = STUDENTS.filter((s) => s.teacherId === teacher.id);
  const passes = state.passes.filter((p) => p.teacherId === teacher.id);
  const pending = passes.filter((p) => p.status === "pending").sort((a, b) => a.requestedAt - b.requestedAt);
  const active = passes.filter((p) => p.status === "active").sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  const overdue = active.filter((p) => isOverdue(p, now, state.settings));
  const unverified = passes.filter(isUnverified).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  const today = passes.filter((p) => isSameDay(p.requestedAt, now)).sort((a, b) => b.requestedAt - a.requestedAt);
  return { state, now, teacher, roster, passes, pending, active, overdue, unverified, today };
}

function EndPassButton({ pass }: { pass: Pass }) {
  const { actions } = useDemo();
  return (
    <Button size="sm" variant="secondary" icon={LogIn} onClick={() => actions.endPass(pass.id)}>
      End pass
    </Button>
  );
}

function AttentionList({ overdue, unverified }: { overdue: Pass[]; unverified: Pass[] }) {
  const { actions } = useDemo();
  const { state } = useDemo();
  const now = useNow();
  if (!overdue.length && !unverified.length) {
    return <EmptyState icon={CircleCheck} title="Nothing needs attention" body="Overdue passes and returns waiting for your confirmation appear here." />;
  }
  return (
    <ul className="space-y-2.5">
      {overdue.map((p) => {
        const s = STUDENTS.find((x) => x.id === p.studentId)!;
        const over = elapsedMs(p, now) - limitMs(p, state.settings);
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-crit/35 bg-crit-bg/50 p-3">
            <Clock3 className="size-5 shrink-0 text-crit-ink" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold text-ink">
                {s.firstName} {s.lastName} is overdue
              </div>
              <div className="text-[13px] text-ink-2">
                {getDestination(p.destinationId).name} · {formatMinutes(over / 60_000)} past the limit
              </div>
            </div>
            <EndPassButton pass={p} />
          </li>
        );
      })}
      {unverified.map((p) => {
        const s = STUDENTS.find((x) => x.id === p.studentId)!;
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/50 bg-warn-bg/50 p-3">
            <ShieldQuestionMark className="size-5 shrink-0 text-warn-ink" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold text-ink">
                Confirm {s.firstName} {s.lastName} is back
              </div>
              <div className="text-[13px] text-ink-2">
                Checked in from {getDestination(p.destinationId).name.toLowerCase()} {formatRelative(p.endedAt!, now)} · out for{" "}
                {formatMinutes(elapsedMs(p, now) / 60_000)}
              </div>
            </div>
            <Button size="sm" variant="success" icon={CircleCheck} onClick={() => actions.verify(p.id)}>
              Confirm return
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function TeacherDashboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state, now, teacher, roster, pending, active, overdue, unverified, today, passes } = useClass();
  const block = blockAt(now);
  const limit = state.settings.classPassLimit;

  return (
    <>
      <PageHeader
        eyebrow={`${block.label} · ${teacher.room} · ${roster.length} students`}
        title={`${teacher.subject} — ${teacher.displayName}`}
        description="Approve requests, see who is out of class and confirm returns. Capacity information covers the whole building."
        actions={
          <Button variant="secondary" icon={Inbox} onClick={() => onNavigate("active-passes")}>
            All class passes
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Pending requests" value={pending.length} icon={Hourglass} tone="warn" sub={pending[0] ? `Oldest ${formatRelative(pending[0].requestedAt, now)}` : "Queue is clear"} />
        <StatTile label="Out of class now" value={`${active.length} / ${limit}`} icon={DoorOpen} sub={active.length >= limit ? "Class limit reached" : `Class limit is ${limit} at a time`} />
        <StatTile label="Overdue passes" value={overdue.length} icon={Clock3} tone="crit" emphasis={overdue.length > 0} sub="Past the destination time limit" />
        <StatTile label="Returns to confirm" value={unverified.length} icon={ShieldQuestionMark} tone="warn" sub="Student checked in, not yet confirmed" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Card
            title="Incoming requests"
            subtitle="Oldest first. Each request shows building-wide capacity for its destination."
            action={pending.length > 0 && <Badge tone="warn">{pending.length} waiting</Badge>}
          >
            {pending.length ? (
              <div className="space-y-3">
                {pending.map((p) => (
                  <RequestCard key={p.id} pass={p} />
                ))}
              </div>
            ) : (
              <EmptyState icon={Inbox} title="No pending requests" body="New requests from your students appear here instantly." />
            )}
          </Card>

          <Card title="Out of class now" subtitle={`${active.length} of ${limit} allowed at once`}>
            {active.length ? (
              <div className="space-y-2.5">
                {active.map((p) => (
                  <ActivePassRow key={p.id} pass={p} actionsSlot={<EndPassButton pass={p} />} />
                ))}
              </div>
            ) : (
              <EmptyState icon={Users} title="Everyone is in class" body="Approved passes appear here with a live timer." />
            )}
          </Card>

          <Card title="Needs attention" subtitle="Overdue passes and unverified returns">
            <AttentionList overdue={overdue} unverified={unverified} />
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Destination capacity" subtitle="Building-wide passes and facility status">
            <DestinationCapacity />
            <p className="mt-3 text-xs text-ink-3">Bathroom status comes from anonymous, simulated occupancy estimates.</p>
          </Card>

          <Card title="Class roster" subtitle={`${roster.length - active.length} in class · ${active.length} out`}>
            <ul className="divide-y divide-line">
              {roster.map((s) => {
                const p = passes
                  .filter((x) => x.studentId === s.id && (x.status === "active" || x.status === "pending" || isUnverified(x)))
                  .sort((a, b) => b.requestedAt - a.requestedAt)[0];
                const todayCount = today.filter((x) => x.studentId === s.id && x.startedAt).length;
                return (
                  <li key={s.id} className="flex items-center gap-3 py-2">
                    <Avatar first={s.firstName} last={s.lastName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-ink">
                        {s.firstName} {s.lastName}
                      </div>
                      <div className="text-xs text-ink-3">
                        {todayCount} {todayCount === 1 ? "pass" : "passes"} today
                        {p && ` · ${getDestination(p.destinationId).shortName}`}
                      </div>
                    </div>
                    {p ? <PassStatusBadge status={displayStatus(p, now, state.settings)} /> : <Badge tone="muted">In class</Badge>}
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

type Tab = "requests" | "out" | "attention" | "log";

export function TeacherPassesView() {
  const { now, teacher, pending, active, overdue, unverified, today } = useClass();
  const [tab, setTab] = useState<Tab>("requests");

  return (
    <>
      <PageHeader
        title="Active Passes"
        eyebrow={`${teacher.displayName} · ${teacher.subject} · ${teacher.room}`}
        description="Every pass for your class today, from request to confirmed return."
      />
      <div className="mb-5 overflow-x-auto">
        <Segmented<Tab>
          label="Pass list"
          value={tab}
          onChange={setTab}
          options={[
            { value: "requests", label: `Requests (${pending.length})` },
            { value: "out", label: `Out now (${active.length})` },
            { value: "attention", label: `Needs attention (${overdue.length + unverified.length})` },
            { value: "log", label: `Today's log (${today.length})` },
          ]}
        />
      </div>

      {tab === "requests" && (
        <Card title="Pending requests" subtitle="Approve to start the student's pass timer immediately.">
          {pending.length ? (
            <div className="space-y-3">
              {pending.map((p) => (
                <RequestCard key={p.id} pass={p} />
              ))}
            </div>
          ) : (
            <EmptyState icon={Inbox} title="No pending requests" body="New requests from your students appear here instantly." />
          )}
        </Card>
      )}

      {tab === "out" && (
        <Card title="Out of class now" subtitle="Live timers against each destination's limit">
          {active.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {active.map((p) => (
                <ActivePassRow key={p.id} pass={p} actionsSlot={<EndPassButton pass={p} />} />
              ))}
            </div>
          ) : (
            <EmptyState icon={Users} title="Everyone is in class" body="Approved passes appear here with a live timer." />
          )}
        </Card>
      )}

      {tab === "attention" && (
        <Card title="Needs attention" subtitle="Overdue passes and returns waiting for your confirmation">
          <AttentionList overdue={overdue} unverified={unverified} />
        </Card>
      )}

      {tab === "log" && (
        <Card title="Today's log" subtitle={`All requests from your class on ${new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}`}>
          {today.length ? (
            <PassHistoryTable passes={today} showStudent />
          ) : (
            <EmptyState icon={Inbox} title="No passes yet today" />
          )}
        </Card>
      )}

      <p className="mt-4 text-xs text-ink-3">Times use the simulated school clock ({formatClock(now)}).</p>
    </>
  );
}
