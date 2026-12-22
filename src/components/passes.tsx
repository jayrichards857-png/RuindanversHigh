"use client";

import {
  ArrowLeftRight,
  BookOpen,
  Building,
  CircleCheck,
  HeartHandshake,
  Hourglass,
  LogIn,
  MapPin,
  MessageCircleQuestion,
  Send,
  Siren,
  Stethoscope,
  Toilet,
  UserCheck,
  X,
  type LucideIcon,
  Info,
} from "lucide-react";
import { useState } from "react";
import { formatClock, formatMinutes, formatRelative, formatTimer } from "@/lib/format";
import { displayStatus, elapsedMs, isOverdue, limitMs, passCode } from "@/lib/passes";
import { STAGE_RANK, passLimitMin, stageFor } from "@/lib/policy";
import { getDestination, getStudent, getTeacher } from "@/lib/school";
import type { DestinationKind, Pass } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { Avatar, Badge, Button, FloorDot, LevelBadge, PassStatusBadge, cx } from "./ui";
import { BrandMark } from "./shell";

export const KIND_ICON: Record<DestinationKind, LucideIcon> = {
  bathroom: Toilet,
  nurse: Stethoscope,
  office: Building,
  library: BookOpen,
  counseling: HeartHandshake,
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
      <span className="font-normal text-ink-3"> / {passLimitMin(pass, state.settings)}:00</span>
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
  const caps = useCapabilities();
  const stage = stageFor(pass, now, state.settings);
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
              <div className="text-xs font-medium text-white/70">RealPass digital pass</div>
              <div className="text-sm font-semibold">{student.firstName} {student.lastName} · Grade {student.grade}</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            <span className="size-2 animate-pulse-ring rounded-full bg-good" aria-hidden />
            {pass.urgent ? "Urgent · Live" : pass.accommodation ? "Accommodation · Live" : "Approved · Live"}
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
            <span>
              {pass.urgent ? "Started immediately (urgent access)" : pass.decidedBy === "policy" ? "Approved automatically" : `Approved by ${pass.decidedByName ?? teacher.displayName}`} at{" "}
              {formatClock(pass.startedAt!)}
            </span>
            <span>
              {over ? `${formatTimer(-remaining)} over the ${lim / 60_000}-minute limit` : `${formatTimer(remaining)} left of ${lim / 60_000} min`}
            </span>
          </div>
          {STAGE_RANK[stage] >= 1 && (
            <p className="mt-3 rounded-lg bg-white/15 px-3 py-2 text-[13px]">
              {STAGE_RANK[stage] >= 2
                ? "Your pass time is up. Please head back to class. If something is wrong, tell any staff member."
                : "A few minutes left. Start heading back when you can."}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 bg-navy-900 px-6 py-4 sm:px-7">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-navy-200">
          <span>
            Pass code <span className="font-mono text-sm font-bold tracking-widest text-white">{passCode(pass)}</span>
          </span>
          <span>Reason: {pass.reason}</span>
          <span className="tabular">Now {formatClock(now, true)}</span>
          {facility && (
            <span className="inline-flex items-center gap-1.5">
              Facility status <LevelBadge level={facility.level} />
            </span>
          )}
        </div>
        {caps.selfReturn ? (
          <Button variant="secondary" size="lg" icon={LogIn} onClick={() => actions.returnPass(pass.id)} className="border-white bg-white text-navy-900 hover:bg-brand-50">
            I&apos;m back in class
          </Button>
        ) : (
          <span className="max-w-xs text-xs text-navy-200">Your teacher ends this pass when you are back in the room.</span>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Student: waiting for a decision                                     */
/* ------------------------------------------------------------------ */

export function PendingRequestCard({ pass, onSwitchToTeacher }: { pass: Pass; onSwitchToTeacher?: () => void }) {
  const { actions } = useDemo();
  const now = useNow();
  const [answer, setAnswer] = useState("");
  const dest = getDestination(pass.destinationId);
  const teacher = getTeacher(pass.teacherId);
  const approver = pass.coveredBy ? `${pass.coveredBy} (substitute)` : teacher.displayName;
  const countdown = pass.autoDecideAt ? Math.max(0, pass.autoDecideAt - now) : null;
  const question = pass.info && !pass.info.answer ? pass.info : null;

  return (
    <section aria-label="Pending pass request" className="rounded-3xl border border-warn/50 bg-white p-6 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warn-bg text-warn-ink">
            <Hourglass className="size-6" aria-hidden />
          </span>
          <div>
            <Badge tone="warn" icon={Hourglass}>Pending approval</Badge>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">Waiting for {approver}</h2>
            <p className="mt-1 text-sm text-ink-2">
              {dest.name} · {pass.reason} · requested {formatRelative(pass.requestedAt, now)}
            </p>
          </div>
        </div>
        <Button variant="danger" icon={X} onClick={() => actions.cancel(pass.id)}>
          Cancel request
        </Button>
      </div>

      {pass.autoNote && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-sm text-ink-2">
          <Info className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          <span>
            <span className="font-semibold text-ink">Why it went to your teacher: </span>
            {pass.autoNote}
          </span>
        </p>
      )}
      {question && (
        <div className="mt-5 rounded-2xl border border-brand-200 bg-brand-50/60 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <MessageCircleQuestion className="size-4 text-brand-600" aria-hidden /> {question.askedBy} asked: “{question.question}”
          </p>
          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              actions.answerInfo(pass.id, answer);
              setAnswer("");
            }}
          >
            <input
              value={answer}
              onChange={(e) => setAnswer(e.target.value.slice(0, 140))}
              placeholder="Type a short answer"
              aria-label="Your answer"
              className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-white px-3 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
            />
            <Button type="submit" icon={Send} disabled={!answer.trim()}>
              Send answer
            </Button>
          </form>
        </div>
      )}
      {pass.info?.answer && (
        <p className="mt-4 text-[13px] text-ink-2">
          You answered “{pass.info.answer}”. {approver} will decide shortly.
        </p>
      )}

      {onSwitchToTeacher && (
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
      )}
    </section>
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

export function PassHistoryTable({ passes, showStudent, showTeacher, detailed }: { passes: Pass[]; showStudent?: boolean; showTeacher?: boolean; detailed?: boolean }) {
  const { state } = useDemo();
  const now = useNow();
  const named = showStudent ? passes.filter((p) => p.studentId) : passes;
  return (
    <>
    <div className="overflow-x-auto rounded-xl border border-line scroll-thin">
      <table className={cx("w-full border-collapse text-sm", detailed ? "min-w-[860px]" : "min-w-[640px]")}>
        <thead className="bg-canvas text-left text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2.5 font-semibold">Requested</th>
            {showStudent && <th scope="col" className="px-3 py-2.5 font-semibold">Student</th>}
            <th scope="col" className="px-3 py-2.5 font-semibold">Destination</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Reason</th>
            {showTeacher && <th scope="col" className="px-3 py-2.5 font-semibold">Teacher</th>}
            {detailed && <th scope="col" className="px-3 py-2.5 font-semibold">Approved</th>}
            {detailed && <th scope="col" className="px-3 py-2.5 font-semibold">Returned</th>}
            <th scope="col" className="px-3 py-2.5 text-right font-semibold">Pass duration</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {named.map((p) => {
            const st = getStudent(p.studentId);
            const dest = getDestination(p.destinationId);
            const status = displayStatus(p, now, state.settings);
            return (
              <tr key={p.id} className="border-t border-line">
                <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">
                  {new Date(p.requestedAt).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })} · {formatClock(p.requestedAt)}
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
                  {p.urgent && (
                    <div className="inline-flex items-center gap-1 text-xs text-crit-ink">
                      <Siren className="size-3" aria-hidden /> Urgent
                    </div>
                  )}
                </td>
                {showTeacher && <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{getTeacher(p.teacherId).displayName}</td>}
                {detailed && (
                  <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">
                    {p.startedAt ? formatClock(p.startedAt) : "—"}
                    {p.startedAt && <div className="text-xs text-ink-3">{p.urgent ? "Urgent access" : p.decidedByName}</div>}
                  </td>
                )}
                {detailed && (
                  <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">
                    {p.endedAt ? formatClock(p.endedAt) : "—"}
                    {p.endedAt && (
                      <div className="text-xs text-ink-3">
                        {p.endedBy === "student" ? (p.returnVerified ? `Confirmed${p.confirmedBy ? ` by ${p.confirmedBy}` : ""}` : "Awaiting confirmation") : "Ended by staff"}
                      </div>
                    )}
                  </td>
                )}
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
    {named.length < passes.length && <NamesNotKept n={passes.length - named.length} />}
    </>
  );
}

/** Under a list of names: how many bathroom passes are not in it, and why. */
export function NamesNotKept({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <p className={cx("mt-2 text-xs text-ink-3", className)}>
      {n} finished bathroom {n === 1 ? "pass is" : "passes are"} not listed. RealPass stops showing whose they were 15 minutes after they end, so nobody has a bathroom history.
    </p>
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
