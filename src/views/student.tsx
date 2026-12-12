"use client";

import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock3,
  Hourglass,
  Info,
  Send,
  TicketPlus,
  Timer,
} from "lucide-react";
import { useEffect, useState } from "react";
import { DestinationAvailability } from "@/components/destination";
import { FacilityAvailability } from "@/components/facility";
import { DigitalPass, DestinationIcon, PassHistoryTable, PendingRequestCard } from "@/components/passes";
import { Badge, Button, Card, EmptyState, PageHeader, PassStatusBadge, StatTile, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, isSameDay } from "@/lib/format";
import { currentPassFor, displayStatus, elapsedMs, latestPassFor, policyFor } from "@/lib/passes";
import { blockAt } from "@/lib/schedule";
import { DESTINATIONS, FACILITIES, PERSONA, REASONS, getDestination, getFacility, getStudent, getTeacher } from "@/lib/school";
import type { View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { clearPrefillDestination, peekPrefillDestination, setPrefillDestination } from "@/state/prefill";

type Nav = { onNavigate: (v: View) => void };

function useStudentContext() {
  const { state } = useDemo();
  const now = useNow();
  const student = getStudent(PERSONA.studentId);
  const teacher = getTeacher(student.teacherId);
  const block = blockAt(now);
  return { state, now, student, teacher, block };
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export function StudentDashboard({ onNavigate }: Nav) {
  const { actions } = useDemo();
  const { state, now, student, teacher, block } = useStudentContext();
  const current = currentPassFor(state, student.id);
  const latest = latestPassFor(state, student.id);
  const today = state.passes
    .filter((p) => p.studentId === student.id && isSameDay(p.requestedAt, now))
    .sort((a, b) => b.requestedAt - a.requestedAt);
  const greeting = new Date(now).getHours() < 12 ? "Good morning" : "Good afternoon";

  return (
    <>
      <PageHeader
        eyebrow={`${block.label} · ${teacher.subject} with ${teacher.displayName} · ${teacher.room}`}
        title={`${greeting}, ${student.firstName}`}
        description="Request a pass, follow its status and check which facilities are busy before you go."
        actions={
          !current && (
            <Button icon={TicketPlus} size="lg" onClick={() => onNavigate("request-pass")}>
              Request a pass
            </Button>
          )
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          {current?.status === "active" && <DigitalPass pass={current} />}
          {current?.status === "pending" && (
            <PendingRequestCard
              pass={current}
              onSwitchToTeacher={() => {
                actions.setRole("teacher");
                onNavigate("dashboard");
              }}
            />
          )}
          {!current && (
            <Card title="Where do you need to go?" subtitle="Pick a destination to start a request. Your teacher is notified right away.">
              {latest && latest.requestedAt >= state.sessionStart && <OutcomeNotice passId={latest.id} onNavigate={onNavigate} />}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {DESTINATIONS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setPrefillDestination(d.id);
                      onNavigate("request-pass");
                    }}
                    className="group flex items-center gap-3 rounded-xl border border-line bg-white p-3.5 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/50"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-canvas text-ink-2 group-hover:bg-white group-hover:text-brand-600">
                      <DestinationIcon id={d.id} className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink">{d.name}</span>
                      <DestinationAvailability id={d.id} />
                    </span>
                    <ArrowRight className="size-4 text-ink-3 group-hover:text-brand-600" aria-hidden />
                  </button>
                ))}
              </div>
            </Card>
          )}

          <Card
            title="Today's passes"
            subtitle={`${today.length} ${today.length === 1 ? "pass" : "passes"} so far today`}
            action={
              <Button variant="ghost" size="sm" icon={ClipboardList} onClick={() => onNavigate("active-passes")}>
                Full history
              </Button>
            }
          >
            {today.length ? (
              <ul className="divide-y divide-line">
                {today.map((p) => {
                  const d = getDestination(p.destinationId);
                  return (
                    <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                      <span className="grid size-9 place-items-center rounded-lg bg-canvas text-ink-2">
                        <DestinationIcon id={d.id} className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-ink">{d.name}</div>
                        <div className="tabular text-xs text-ink-3">
                          {formatClock(p.requestedAt)} · {p.reason}
                          {p.startedAt && p.status !== "active" && ` · ${formatMinutes(elapsedMs(p, now) / 60_000)} out`}
                        </div>
                      </div>
                      <PassStatusBadge status={displayStatus(p, now, state.settings)} />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={CalendarDays} title="No passes yet today" body="Passes you request today will appear here." />
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Bathroom availability" subtitle="Live estimate by floor">
            <FacilityAvailability />
          </Card>
          <Card title="Pass guidelines" icon={Info}>
            <ul className="space-y-2.5 text-[13px] text-ink-2">
              {DESTINATIONS.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2">
                  <span>{d.name}</span>
                  <span className="tabular font-semibold text-ink">{policyFor(state.settings, d.id).timeLimitMin} min</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
              One pass at a time. Requests expire after {state.settings.pendingExpiryMinutes} minutes without a response.
              Tap “I&apos;m back in class” as soon as you return.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}

function OutcomeNotice({ passId, onNavigate }: { passId: string; onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const p = state.passes.find((x) => x.id === passId);
  if (!p) return null;
  const d = getDestination(p.destinationId);
  const teacher = getTeacher(p.teacherId);
  const when = formatRelative(p.decidedAt ?? p.endedAt ?? p.requestedAt, now);
  if (p.status === "denied") {
    return (
      <div className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-crit/30 bg-crit-bg/60 p-4">
        <CircleX className="mt-0.5 size-5 shrink-0 text-crit-ink" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink">
            {teacher.displayName} denied your request for the {d.name.toLowerCase()} ({when})
          </p>
          {p.denialReason && <p className="mt-0.5 text-ink-2">“{p.denialReason}”</p>}
        </div>
        <Button size="sm" variant="secondary" onClick={() => { setPrefillDestination(d.id); onNavigate("request-pass"); }}>
          Request again
        </Button>
      </div>
    );
  }
  if (p.status === "expired") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-canvas p-4 text-sm">
        <Clock3 className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
        <p className="text-ink-2">
          Your request for the {d.name.toLowerCase()} expired {when} without a response. You can send a new one.
        </p>
      </div>
    );
  }
  if (p.status === "returned") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-good/25 bg-good-bg/60 p-4 text-sm">
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-good-ink" aria-hidden />
        <p className="text-ink-2">
          <span className="font-semibold text-ink">Welcome back.</span> Your pass to the {d.name.toLowerCase()} ended after{" "}
          {formatMinutes(elapsedMs(p, now) / 60_000)}.
          {p.returnVerified === false && ` ${teacher.displayName} will confirm your return.`}
        </p>
      </div>
    );
  }
  if (p.status === "cancelled") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-canvas p-4 text-sm text-ink-2">
        <Info className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
        You cancelled your request for the {d.name.toLowerCase()}.
      </div>
    );
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Request a pass                                                      */
/* ------------------------------------------------------------------ */

export function RequestPassView({ onNavigate }: Nav) {
  const { actions } = useDemo();
  const { state, now, student, teacher } = useStudentContext();
  const facilities = useFacilities();
  const current = currentPassFor(state, student.id);
  const [destId, setDestId] = useState<string | null>(() => peekPrefillDestination());
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => clearPrefillDestination(), []);

  if (current) {
    const d = getDestination(current.destinationId);
    return (
      <>
        <PageHeader title="Request a Pass" description="Send a request to your teacher for approval." />
        <Card>
          <EmptyState
            icon={current.status === "pending" ? Hourglass : Timer}
            title={current.status === "pending" ? `You already have a pending request for the ${d.name.toLowerCase()}` : `You're currently out on a pass to the ${d.name.toLowerCase()}`}
            body="Students can hold one pass at a time. Return or cancel your current pass before requesting another."
            action={
              <Button icon={ArrowRight} onClick={() => onNavigate("dashboard")}>
                View my pass
              </Button>
            }
          />
        </Card>
      </>
    );
  }

  const dest = destId ? getDestination(destId) : null;
  const facility = dest?.facilityId ? facilities[dest.facilityId] : undefined;
  const quietest = FACILITIES.map((m) => facilities[m.id]).sort((a, b) => a.utilization - b.utilization)[0];
  const suggestAlt = facility && facility.level !== "normal" && quietest.id !== facility.id && quietest.level === "normal";
  const canSend = !!dest && !!reason;
  const secs = state.settings.autoDecideSeconds;

  const submit = () => {
    if (!dest || !reason) return;
    actions.requestPass(dest.id, reason, note);
    onNavigate("dashboard");
  };

  return (
    <>
      <PageHeader
        title="Request a Pass"
        description={`Your request goes to ${teacher.displayName} (${teacher.subject}, ${teacher.room}) for approval.`}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <Card title="1. Choose a destination">
            <div role="radiogroup" aria-label="Destination" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {DESTINATIONS.map((d) => {
                const selected = d.id === destId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setDestId(d.id);
                      if (!dest || getDestination(d.id).kind !== dest.kind) setReason(null);
                    }}
                    className={cx(
                      "flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors",
                      selected ? "border-brand-600 bg-brand-50 ring-2 ring-brand-600/20" : "border-line bg-white hover:border-brand-300",
                    )}
                  >
                    <span className="flex items-center justify-between">
                      <span className={cx("grid size-10 place-items-center rounded-xl", selected ? "bg-brand-600 text-white" : "bg-canvas text-ink-2")}>
                        <DestinationIcon id={d.id} className="size-5" />
                      </span>
                      <span className="text-xs font-medium text-ink-3">Floor {d.floor}</span>
                    </span>
                    <span className="text-sm font-semibold text-ink">{d.name}</span>
                    <span className="text-xs text-ink-3">{d.location}</span>
                    <DestinationAvailability id={d.id} showLimit />
                  </button>
                );
              })}
            </div>
            {suggestAlt && dest && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-warn/50 bg-warn-bg/60 p-3.5 text-sm">
                <Info className="size-5 shrink-0 text-warn-ink" aria-hidden />
                <p className="min-w-0 flex-1 text-ink-2">
                  The {dest.name.toLowerCase()} is {facility!.level} right now. The {getFacility(quietest.id).name.toLowerCase()} is quieter.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setDestId(quietest.id)}>
                  Switch to {getFacility(quietest.id).name.split(" ")[0].toLowerCase()} floor
                </Button>
              </div>
            )}
          </Card>

          <Card title="2. Select a reason" subtitle={dest ? undefined : "Choose a destination first."}>
            {dest ? (
              <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-2">
                {REASONS[dest.kind].map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={reason === r}
                    onClick={() => setReason(r)}
                    className={cx(
                      "h-10 rounded-full border px-4 text-sm font-medium transition-colors",
                      reason === r ? "border-brand-600 bg-brand-600 text-white" : "border-line-strong bg-white text-ink hover:border-brand-300",
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-3">Reasons depend on where you are going.</p>
            )}
            <label className="mt-5 block">
              <span className="text-sm font-semibold text-ink">Note for your teacher <span className="font-normal text-ink-3">(optional)</span></span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 140))}
                rows={2}
                placeholder="Anything your teacher should know"
                className="mt-2 w-full resize-none rounded-xl border border-line-strong bg-white px-3 py-2.5 text-base text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
              />
              <span className="tabular mt-1 block text-right text-xs text-ink-3">{note.length}/140</span>
            </label>
          </Card>
        </div>

        <div className="min-w-0">
          <div className="sticky top-24 space-y-4">
            <Card title="Your request">
              <dl className="space-y-3 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Destination</dt>
                  <dd className="text-right font-semibold text-ink">{dest?.name ?? "Not selected"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Reason</dt>
                  <dd className="text-right font-semibold text-ink">{reason ?? "Not selected"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Time limit</dt>
                  <dd className="text-right font-semibold text-ink">{dest ? `${policyFor(state.settings, dest.id).timeLimitMin} min` : "—"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Approver</dt>
                  <dd className="text-right font-semibold text-ink">{teacher.displayName}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Requested at</dt>
                  <dd className="tabular text-right font-semibold text-ink">{formatClock(now)}</dd>
                </div>
              </dl>
              <Button className="mt-5 w-full" size="lg" icon={Send} disabled={!canSend} onClick={submit}>
                Send request
              </Button>
              {!canSend && <p className="mt-2 text-center text-xs text-ink-3">Choose a destination and a reason to continue.</p>}
            </Card>
            <div className="rounded-xl border border-line bg-white p-4 text-[13px] text-ink-2">
              <Badge tone="brand" className="mb-2">Demo behavior</Badge>
              <p>
                {secs > 0
                  ? `A simulated teacher answers after ${secs} seconds. To approve it yourself, switch to the Teacher role before then.`
                  : "Simulated teacher responses are off. Switch to the Teacher role to approve or deny."}{" "}
                You can change this in Settings.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Student: Active passes & history                                    */
/* ------------------------------------------------------------------ */

export function StudentPassesView({ onNavigate }: Nav) {
  const { actions } = useDemo();
  const { state, now, student } = useStudentContext();
  const current = currentPassFor(state, student.id);
  const mine = state.passes.filter((p) => p.studentId === student.id).sort((a, b) => b.requestedAt - a.requestedAt);
  const weekAgo = now - 7 * 24 * 60 * 60_000;
  const week = mine.filter((p) => p.requestedAt >= weekAgo);
  const completed = mine.filter((p) => p.status === "returned");
  const avg = completed.length ? completed.reduce((a, p) => a + elapsedMs(p, now), 0) / completed.length / 60_000 : 0;
  const notGranted = mine.filter((p) => p.status === "denied" || p.status === "expired").length;

  return (
    <>
      <PageHeader title="Active Passes" description="Your current pass and every pass you have requested." />
      <div className="space-y-6">
        {current?.status === "active" && <DigitalPass pass={current} />}
        {current?.status === "pending" && (
          <PendingRequestCard
            pass={current}
            onSwitchToTeacher={() => {
              actions.setRole("teacher");
              onNavigate("dashboard");
            }}
          />
        )}
        {!current && (
          <Card>
            <EmptyState
              icon={Timer}
              title="You don't have an active pass"
              body="When a teacher approves a request, your live pass appears here and on your dashboard."
              action={
                <Button icon={TicketPlus} onClick={() => onNavigate("request-pass")}>
                  Request a pass
                </Button>
              }
            />
          </Card>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <StatTile label="Passes in the last 7 days" value={week.length} icon={CalendarDays} />
          <StatTile label="Average pass duration" value={formatMinutes(avg)} sub="Completed passes, approval to return" icon={Timer} />
          <StatTile label="Denied or expired" value={notGranted} icon={CircleX} tone="warn" />
        </div>

        <Card title="Pass history" subtitle="Most recent first">
          <PassHistoryTable passes={mine} />
        </Card>
      </div>
    </>
  );
}
