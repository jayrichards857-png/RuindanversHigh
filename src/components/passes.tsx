"use client";

import {
  ArrowLeftRight,
  BookOpen,
  Building,
  Check,
  CircleCheck,
  Clock3,
  Hourglass,
  LogIn,
  MapPin,
  Stethoscope,
  Toilet,
  UserCheck,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { formatClock, formatMinutes, formatRelative, formatTimer } from "@/lib/format";
import { displayStatus, elapsedMs, isOverdue, limitMs, policyFor } from "@/lib/passes";
import { DENIAL_REASONS, getDestination, getStudent, getTeacher } from "@/lib/school";
import type { DestinationKind, Pass } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { Avatar, Badge, Button, FloorDot, LevelBadge, PassStatusBadge, cx } from "./ui";
import { BrandMark } from "./shell";

export const KIND_ICON: Record<DestinationKind, LucideIcon> = {
  bathroom: Toilet,
  nurse: Stethoscope,
  office: Building,
  library: BookOpen,
};

export function DestinationIcon({ id, className }: { id: string; className?: string }) {
  const Icon = KIND_ICON[getDestination(id).kind];
  return <Icon className={className} aria-hidden />;
}

/** Elapsed vs limit bar. Over the limit it turns critical. */
export function ElapsedBar({ pass, className }: { pass: Pass; className?: string }) {
  const { state } = useDemo();
  const now = useNow();
  const el = elapsedMs(pass, now);
  const lim = limitMs(pass, state.settings);
  const over = el > lim;
  const pctUsed = Math.min(100, (el / lim) * 100);
  return (
    <div className={cx("h-1.5 w-full rounded-full", over ? "bg-crit/15" : "bg-brand-100", className)} aria-hidden>
      <div className={cx("h-full rounded-full transition-[width] duration-1000", over ? "bg-crit" : "bg-brand-600")} style={{ width: `${pctUsed}%` }} />
    </div>
  );
}

export function PassTimer({ pass, className }: { pass: Pass; className?: string }) {
  const { state } = useDemo();
  const now = useNow();
  const over = isOverdue(pass, now, state.settings);
  return (
    <span className={cx("tabular font-semibold", over ? "text-crit-ink" : "text-ink", className)}>
      {formatTimer(elapsedMs(pass, now))}
      <span className="font-normal text-ink-3"> / {policyFor(state.settings, pass.destinationId).timeLimitMin}:00</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Student: the live digital pass                                      */
/* ------------------------------------------------------------------ */

export function DigitalPass({ pass }: { pass: Pass }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const dest = getDestination(pass.destinationId);
  const student = getStudent(pass.studentId);
  const teacher = getTeacher(pass.teacherId);
  const el = elapsedMs(pass, now);
  const lim = limitMs(pass, state.settings);
  const over = el > lim;
  const remaining = lim - el;
  const facility = dest.facilityId ? facilities[dest.facilityId] : undefined;

  return (
    <section aria-label="Your active hall pass" className="overflow-hidden rounded-3xl text-white shadow-[0_18px_40px_-18px_rgba(10,26,58,0.6)]">
      <div className="pass-live relative p-6 sm:p-7">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrandMark className="size-8" />
            <div>
              <div className="text-xs font-medium text-white/70">PassSmart digital pass</div>
              <div className="text-sm font-semibold">{student.firstName} {student.lastName} · Grade {student.grade}</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            <span className="size-2 animate-pulse-ring rounded-full bg-good" aria-hidden />
            Approved · Live
          </span>
        </div>

        <div className="mt-7 grid gap-6 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white/70">Destination</div>
            <div className="mt-1 flex items-center gap-2.5">
              <DestinationIcon id={dest.id} className="size-7 shrink-0" />
              <span className="font-display text-[30px] font-bold leading-tight tracking-tight">{dest.name}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-sm text-white/80">
              <MapPin className="size-4" aria-hidden />
              {dest.location} · from {teacher.room}
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-xs font-medium text-white/70">Time out</div>
            <div className={cx("tabular font-display text-[52px] font-bold leading-none tracking-tight", over && "text-[#ffb4b4]")}>
              {formatTimer(el)}
            </div>
          </div>
        </div>

        <div className="mt-5">
          <div className="h-2 w-full rounded-full bg-white/20" aria-hidden>
            <div
              className={cx("h-full rounded-full transition-[width] duration-1000", over ? "bg-[#ff8a8a]" : "bg-white")}
              style={{ width: `${Math.min(100, (el / lim) * 100)}%` }}
            />
          </div>
          <div className="tabular mt-2 flex justify-between text-xs text-white/75">
            <span>Approved by {teacher.displayName} at {formatClock(pass.startedAt!)}</span>
            <span>
              {over ? `${formatTimer(-remaining)} over the ${lim / 60_000}-minute limit` : `${formatTimer(remaining)} left of ${lim / 60_000} min`}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 bg-navy-900 px-6 py-4 sm:px-7">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-navy-200">
          <span>Pass {pass.id}</span>
          <span>Reason: {pass.reason}</span>
          <span className="tabular">Now {formatClock(now, true)}</span>
          {facility && (
            <span className="inline-flex items-center gap-1.5">
              Facility status <LevelBadge level={facility.level} />
            </span>
          )}
        </div>
        <Button variant="secondary" size="lg" icon={LogIn} onClick={() => actions.returnPass(pass.id)} className="border-white bg-white text-navy-900 hover:bg-brand-50">
          I&apos;m back in class
        </Button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Student: waiting for a decision                                     */
/* ------------------------------------------------------------------ */

export function PendingRequestCard({ pass, onSwitchToTeacher }: { pass: Pass; onSwitchToTeacher: () => void }) {
  const { actions } = useDemo();
  const now = useNow();
  const dest = getDestination(pass.destinationId);
  const teacher = getTeacher(pass.teacherId);
  const countdown = pass.autoDecideAt ? Math.max(0, pass.autoDecideAt - now) : null;

  return (
    <section aria-label="Pending pass request" className="rounded-3xl border border-warn/50 bg-white p-6 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warn-bg text-warn-ink">
            <Hourglass className="size-6" aria-hidden />
          </span>
          <div>
            <Badge tone="warn" icon={Hourglass}>Pending approval</Badge>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">Waiting for {teacher.displayName}</h2>
            <p className="mt-1 text-sm text-ink-2">
              {dest.name} · {pass.reason} · requested {formatRelative(pass.requestedAt, now)}
            </p>
          </div>
        </div>
        <Button variant="danger" icon={X} onClick={() => actions.cancel(pass.id)}>
          Cancel request
        </Button>
      </div>

      <div className="mt-6 rounded-2xl bg-canvas p-4">
        <div className="flex items-start gap-3">
          <ArrowLeftRight className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-ink">Demo: try approving it yourself</p>
            <p className="mt-0.5 text-ink-2">
              Switch to the Teacher role to approve or deny this request.{" "}
              {countdown !== null ? (
                <>
                  Otherwise a simulated teacher will respond in{" "}
                  <span className="tabular font-semibold text-ink">{formatTimer(countdown)}</span>.
                </>
              ) : (
                <>Simulated teacher responses are off, so it stays pending until someone decides or it expires.</>
              )}
            </p>
            <Button className="mt-3" size="sm" variant="navy" icon={UserCheck} onClick={onSwitchToTeacher}>
              Switch to Teacher
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Teacher: incoming request                                           */
/* ------------------------------------------------------------------ */

export function RequestCard({ pass }: { pass: Pass }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const [denying, setDenying] = useState(false);
  const student = getStudent(pass.studentId);
  const dest = getDestination(pass.destinationId);
  const policy = policyFor(state.settings, dest.id);
  const out = state.passes.filter((p) => p.status === "active" && p.destinationId === dest.id).length;
  const atCapacity = out >= policy.maxConcurrent;
  const facility = dest.facilityId ? facilities[dest.facilityId] : undefined;
  const expiresIn = state.settings.pendingExpiryMinutes * 60_000 - (now - pass.requestedAt);

  return (
    <div className="animate-fade-in rounded-xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar first={student.firstName} last={student.lastName} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-ink">
              {student.firstName} {student.lastName}
            </span>
            <span className="text-xs text-ink-3">Grade {student.grade}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
            <DestinationIcon id={dest.id} className="size-4 text-ink-3" />
            <span className="font-medium text-ink">{dest.name}</span>
            <span aria-hidden>·</span>
            <span>{pass.reason}</span>
          </div>
          {pass.note && <p className="mt-1 text-[13px] italic text-ink-3">“{pass.note}”</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">
            <span className="tabular">Requested {formatClock(pass.requestedAt)} ({formatRelative(pass.requestedAt, now)})</span>
            <span aria-hidden>·</span>
            <span className="tabular">Expires in {formatTimer(Math.max(0, expiresIn))}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={atCapacity ? "crit" : "neutral"}>
              {out} of {policy.maxConcurrent} school passes in use
            </Badge>
            {facility && <LevelBadge level={facility.level} />}
            <Badge tone="muted" icon={Clock3}>{policy.timeLimitMin} min limit</Badge>
          </div>
        </div>
        {!denying && (
          <div className="flex w-full gap-2 sm:w-auto">
            <Button variant="danger" icon={X} onClick={() => setDenying(true)} className="flex-1 sm:flex-none">
              Deny
            </Button>
            <Button variant="success" icon={Check} onClick={() => actions.approve(pass.id)} className="flex-1 sm:flex-none">
              Approve
            </Button>
          </div>
        )}
      </div>
      {denying && (
        <div className="mt-3 rounded-lg bg-canvas p-3">
          <p className="mb-2 text-[13px] font-semibold text-ink">Choose a reason to send with the denial</p>
          <div className="flex flex-wrap gap-2">
            {DENIAL_REASONS.map((r) => (
              <Button key={r} size="sm" variant="secondary" onClick={() => actions.deny(pass.id, r)}>
                {r}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setDenying(false)}>
              Back
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

export function ActivePassRow({
  pass,
  showTeacher,
  actionsSlot,
}: {
  pass: Pass;
  showTeacher?: boolean;
  actionsSlot?: React.ReactNode;
}) {
  const { state } = useDemo();
  const now = useNow();
  const student = getStudent(pass.studentId);
  const dest = getDestination(pass.destinationId);
  const teacher = getTeacher(pass.teacherId);
  const status = displayStatus(pass, now, state.settings);
  return (
    <div className={cx("rounded-xl border bg-white p-3.5", status === "overdue" ? "border-crit/40" : "border-line")}>
      <div className="flex flex-wrap items-center gap-3">
        <Avatar first={student.firstName} last={student.lastName} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="truncate text-sm font-semibold text-ink">
              {student.firstName} {student.lastName}
            </span>
            {showTeacher && <span className="text-xs text-ink-3">{teacher.displayName} · {teacher.room}</span>}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-2">
            <FloorDot floor={dest.floor} />
            <span className="truncate">{dest.name}</span>
          </div>
        </div>
        <div className="text-right">
          <PassTimer pass={pass} className="text-sm" />
          <div className="mt-0.5">
            <PassStatusBadge status={status} />
          </div>
        </div>
        {actionsSlot}
      </div>
      {pass.status === "active" && <ElapsedBar pass={pass} className="mt-3" />}
    </div>
  );
}

export function PassHistoryTable({ passes, showStudent, showTeacher }: { passes: Pass[]; showStudent?: boolean; showTeacher?: boolean }) {
  const { state } = useDemo();
  const now = useNow();
  return (
    <div className="overflow-x-auto rounded-xl border border-line scroll-thin">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead className="bg-canvas text-left text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2.5 font-semibold">Requested</th>
            {showStudent && <th scope="col" className="px-3 py-2.5 font-semibold">Student</th>}
            <th scope="col" className="px-3 py-2.5 font-semibold">Destination</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Reason</th>
            {showTeacher && <th scope="col" className="px-3 py-2.5 font-semibold">Teacher</th>}
            <th scope="col" className="px-3 py-2.5 text-right font-semibold">Pass duration</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {passes.map((p) => {
            const st = getStudent(p.studentId);
            const dest = getDestination(p.destinationId);
            const status = displayStatus(p, now, state.settings);
            return (
              <tr key={p.id} className="border-t border-line">
                <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">
                  {new Date(p.requestedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {formatClock(p.requestedAt)}
                </td>
                {showStudent && (
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                    {st.firstName} {st.lastName}
                  </td>
                )}
                <td className="whitespace-nowrap px-3 py-2.5 text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <FloorDot floor={dest.floor} />
                    {dest.name}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-ink-2">
                  {p.reason}
                  {p.denialReason && <div className="text-xs text-crit-ink">Teacher: {p.denialReason}</div>}
                </td>
                {showTeacher && <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{getTeacher(p.teacherId).displayName}</td>}
                <td className="tabular whitespace-nowrap px-3 py-2.5 text-right text-ink">
                  {p.startedAt ? (p.status === "active" ? formatTimer(elapsedMs(p, now)) : formatMinutes(elapsedMs(p, now) / 60_000)) : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <PassStatusBadge status={status} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function NoPassesNote() {
  return (
    <div className="flex items-center gap-2 text-sm text-ink-3">
      <CircleCheck className="size-4 text-good-ink" aria-hidden />
      Nothing needs your attention.
    </div>
  );
}
