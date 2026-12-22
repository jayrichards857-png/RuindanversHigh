"use client";

import {
  CircleCheck,
  CircleHelp,
  Clock3,
  Hourglass,
  LogIn,
  MessageCircleQuestion,
  PauseCircle,
  ShieldAlert,
  ShieldCheck,
  TimerReset,
  Check,
  X,
  Siren,
  HeartHandshake,
} from "lucide-react";
import { formatClock, formatRelative, formatTimer, isSameDay } from "@/lib/format";
import { OPERATIONAL_LABEL, isClosureBlock, operationalStatus, passLimitMin, resolvePolicy, type OperationalStatus } from "@/lib/policy";
import { DENIAL_REASONS, getDestination, getStudent } from "@/lib/school";
import type { FacilityId, Pass } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { useInspector } from "./inspector";
import { Tip, useConfirm, useToast } from "./overlay";
import { DestinationIcon } from "./passes";
import { Avatar, Badge, Button, LevelBadge, cx, type Tone } from "./ui";

const MIN = 60_000;

export const OPS_META: Record<OperationalStatus, { tone: Tone; icon: typeof Clock3 }> = {
  active: { tone: "good", icon: Clock3 },
  approaching: { tone: "brand", icon: Hourglass },
  overdue: { tone: "warn", icon: Clock3 },
  unresolved: { tone: "crit", icon: ShieldAlert },
  "awaiting-confirmation": { tone: "warn", icon: CircleHelp },
  "on-hold": { tone: "neutral", icon: PauseCircle },
};

/** Neutral operational status: never phrased as misconduct. */
export function OpsStatusBadge({ pass }: { pass: Pass }) {
  const { state } = useDemo();
  const now = useNow();
  const st = operationalStatus(pass, now, state.settings);
  if (!st) return null;
  const m = OPS_META[st];
  return (
    <Badge tone={m.tone} icon={m.icon}>
      {OPERATIONAL_LABEL[st]}
    </Badge>
  );
}

const QUESTIONS = ["Can it wait until the end of the lesson?", "Is everything okay?", "Which floor do you need?", "Did you finish the warm-up first?"];

/** Staff controls for one pass. Every action is permission-checked and audited. */
export function PassActions({ pass, size = "sm", showDetails }: { pass: Pass; size?: "sm" | "md"; showDetails?: boolean }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const caps = useCapabilities();
  const confirm = useConfirm();
  const toast = useToast();
  const inspector = useInspector();
  const student = getStudent(pass.studentId);
  const name = `${student.firstName} ${student.lastName}`;
  const dest = getDestination(pass.destinationId);
  const facilities = useFacilities();
  const buttons: React.ReactNode[] = [];

  if (pass.status === "pending" && caps.role !== "student") {
    const policy = resolvePolicy(state, pass.studentId, pass.destinationId, now, { excludePassId: pass.id });
    const closed = policy.requestBlocks.find(isClosureBlock);
    // A full bathroom (trusted anonymous reading) counts as a limit a teacher can only pass with an override.
    const reading = dest.kind === "bathroom" ? facilities[dest.id as FacilityId] : undefined;
    const full = reading && reading.confidence.level !== "insufficient" && reading.confidence.level !== "low" && reading.occupancy >= reading.capacity;
    const fullBlock = full ? { code: "full", message: `${dest.name} is full right now (about ${reading.occupancy} of ${reading.capacity} inside).` } : null;
    const blocks = fullBlock ? [...policy.approvalBlocks, fullBlock] : policy.approvalBlocks;
    const fullNotAllowed = !!fullBlock && !state.settings.autoApproval.staffCanApproveFull;
    const awaitingAnswer = !!pass.info && !pass.info.answer;
    buttons.push(
      <Button
        key="deny"
        size={size}
        variant="danger"
        icon={X}
        disabled={!caps.approve}
        onClick={async () => {
          const r = await confirm({
            title: `Deny ${student.firstName}'s request?`,
            body: `${dest.name} · ${pass.reason}. The student sees your reason.`,
            confirmLabel: "Deny request",
            tone: "danger",
            reason: { label: "Reason for the student", suggestions: DENIAL_REASONS, required: true },
          });
          if (r.ok) {
            actions.deny(pass.id, r.reason);
            toast(`Denied ${name}'s request`, "info");
          }
        }}
      >
        Deny
      </Button>,
    );
    if (!awaitingAnswer && !pass.info) {
      buttons.push(
        <Button
          key="info"
          size={size}
          variant="secondary"
          icon={MessageCircleQuestion}
          disabled={!caps.approve}
          onClick={async () => {
            const r = await confirm({
              title: `Ask ${student.firstName} for more information`,
              body: "The request stays pending. The student answers on their screen.",
              confirmLabel: "Send question",
              reason: { label: "Your question", suggestions: QUESTIONS, required: true },
            });
            if (r.ok) {
              actions.requestInfo(pass.id, r.reason);
              toast(`Question sent to ${student.firstName}`, "info");
            }
          }}
        >
          Ask
        </Button>,
      );
    }
    if (closed || fullNotAllowed) {
      buttons.push(
        <Tip key="approve" label={closed ? closed.message : `${fullBlock!.message} Your school does not allow approving a full bathroom.`}>
          <Button size={size} variant="success" icon={Check} disabled>
            Approve
          </Button>
        </Tip>,
      );
    } else if (blocks.length) {
      buttons.push(
        <Button
          key="approve"
          size={size}
          variant="secondary"
          icon={ShieldCheck}
          disabled={!caps.approve || !caps.override}
          title={!caps.override ? "Substitutes cannot approve over a limit" : undefined}
          onClick={async () => {
            const r = await confirm({
              title: "Approve over a limit?",
              body: (
                <>
                  <ul className="list-disc space-y-1 pl-5">
                    {blocks.map((b) => (
                      <li key={b.code}>{b.message}</li>
                    ))}
                  </ul>
                  <p className="mt-2">Approving records a staff override in the change history.</p>
                </>
              ),
              confirmLabel: "Approve with override",
              tone: "success",
              reason: { label: "Why is this needed?", suggestions: ["Student appears unwell", "Time-sensitive need", "Other students returning now"], required: true },
            });
            if (r.ok) {
              actions.approve(pass.id, { override: true, reason: fullBlock && !policy.approvalBlocks.length ? `${fullBlock.message} Approved anyway: ${r.reason}` : r.reason });
              toast(`Approved ${name} with an override`);
            }
          }}
        >
          Approve (override)
        </Button>,
      );
    } else {
      buttons.push(
        <Button
          key="approve"
          size={size}
          variant="success"
          icon={Check}
          disabled={!caps.approve}
          onClick={() => {
            actions.approve(pass.id);
            toast(`Approved ${name} · ${dest.name}`);
          }}
        >
          Approve
        </Button>,
      );
    }
  }

  if (pass.status === "active" && caps.role !== "student") {
    const st = operationalStatus(pass, now, state.settings);
    if (caps.extend) {
      buttons.push(
        <Button
          key="extend"
          size={size}
          variant="secondary"
          icon={TimerReset}
          onClick={async () => {
            const r = await confirm({
              title: `Give ${student.firstName} 5 more minutes?`,
              body: `The ${passLimitMin(pass, state.settings)}-minute limit becomes ${passLimitMin(pass, state.settings) + 5} minutes for this pass only.`,
              confirmLabel: "Extend by 5 min",
              reason: { label: "Reason", suggestions: ["Nurse visit running long", "Long line", "Student asked for more time"], required: false },
            });
            if (r.ok) {
              actions.extend(pass.id, 5, r.reason || undefined);
              toast(`Extended ${name}'s pass by 5 minutes`);
            }
          }}
        >
          +5 min
        </Button>,
      );
    }
    if ((st === "overdue" || st === "unresolved") && caps.override) {
      buttons.push(
        <Button
          key="hold"
          size={size}
          variant="secondary"
          icon={PauseCircle}
          onClick={async () => {
            const r = await confirm({
              title: "Pause follow-up alerts for this pass?",
              body: "Use this when you already know where the student is (for example, staff confirmed they are with the nurse). Further reminders stop for this pass.",
              confirmLabel: "Pause follow-up alerts",
              reason: { label: "What do you know?", suggestions: ["Confirmed with the nurse", "With a counselor", "Staff member is with the student"], required: true },
            });
            if (r.ok) {
              actions.holdEscalation(pass.id, r.reason);
              toast("Follow-up alerts paused and recorded");
            }
          }}
        >
          Pause follow-up alerts
        </Button>,
      );
    }
    buttons.push(
      <Button
        key="end"
        size={size}
        variant="secondary"
        icon={LogIn}
        disabled={!caps.endPass}
        title={!caps.endPass ? "Ending passes is turned off for teachers in Settings → Permissions" : undefined}
        onClick={async () => {
          const r = await confirm({
            title: `End ${student.firstName}'s pass?`,
            body: "Use this when the student is back in the room or the pass is no longer needed.",
            confirmLabel: "End pass",
            reason: { label: "Reason", suggestions: ["Student returned to class", "Pass no longer needed", "Ended at the bell"], required: false, initial: "Student returned to class" },
          });
          if (r.ok) {
            actions.endPass(pass.id, r.reason || undefined);
            toast(`Ended ${name}'s pass`);
          }
        }}
      >
        End pass
      </Button>,
    );
  }

  if (pass.status === "returned" && pass.returnVerified === false && caps.role !== "student") {
    buttons.push(
      <Button
        key="confirm"
        size={size}
        variant="success"
        icon={CircleCheck}
        onClick={() => {
          actions.verify(pass.id);
          toast(`Confirmed ${student.firstName} is back`);
        }}
      >
        Confirm return
      </Button>,
    );
  }

  if (showDetails) {
    buttons.push(
      <Button key="details" size={size} variant="ghost" onClick={() => inspector.open({ kind: "pass", id: pass.id })}>
        Details
      </Button>,
    );
  }
  if (!buttons.length) return null;
  return <div className="flex flex-wrap gap-2">{buttons}</div>;
}

/* ------------------------------------------------------------------ */
/* Approval queue card                                                 */
/* ------------------------------------------------------------------ */

export function ApprovalCard({ pass }: { pass: Pass }) {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const inspector = useInspector();
  const caps = useCapabilities();
  const student = getStudent(pass.studentId);
  const dest = getDestination(pass.destinationId);
  const policy = resolvePolicy(state, pass.studentId, pass.destinationId, now, { excludePassId: pass.id });
  const out = state.passes.filter((p) => p.status === "active" && p.destinationId === dest.id).length;
  const facility = dest.facilityId ? facilities[dest.facilityId] : undefined;
  const base = pass.info?.answeredAt ?? pass.info?.askedAt ?? pass.requestedAt;
  const expiresIn = state.settings.pendingExpiryMinutes * MIN - (now - base);
  const todays = state.passes.filter((p) => p.studentId === student.id && p.id !== pass.id && isSameDay(p.requestedAt, now));
  const used = todays.filter((p) => p.startedAt);
  // Bathroom passes that are over for a while are only a number (lib/bathroom-privacy.ts).
  const hidden = state.hiddenToday?.[student.id] ?? 0;
  const taken = used.length + hidden;
  const last = !hidden && used.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
  const deadline = now + policy.timeLimitMin * MIN;
  const blocked = policy.approvalBlocks.length > 0 || policy.requestBlocks.some(isClosureBlock);

  return (
    <div className={cx("animate-fade-in rounded-xl border bg-white p-4", blocked ? "border-warn/50" : "border-line")}>
      <div className="flex flex-wrap items-start gap-3">
        <Avatar first={student.firstName} last={student.lastName} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button type="button" onClick={() => inspector.open({ kind: "student", id: student.id })} className="font-semibold text-ink hover:text-brand-700 hover:underline">
              {student.firstName} {student.lastName}
            </button>
            <span className="text-xs text-ink-3">Grade {student.grade}</span>
            {pass.coveredBy && <Badge tone="muted">Sent to {pass.coveredBy}</Badge>}
            {policy.accommodation && <Badge tone="brand" icon={HeartHandshake}>Accommodation</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
            <DestinationIcon id={dest.id} className="size-4 text-ink-3" />
            <span className="font-medium text-ink">{dest.name}</span>
            <span aria-hidden>·</span>
            <span>{pass.reason}</span>
          </div>
          {pass.note && <p className="mt-1 text-[13px] italic text-ink-3">“{pass.note}”</p>}
          {pass.info && (
            <div className="mt-2 rounded-lg bg-canvas px-3 py-2 text-[13px]">
              <div className="text-ink-2">
                <span className="font-semibold text-ink">{pass.info.askedBy}:</span> {pass.info.question}
              </div>
              <div className={cx("mt-0.5", pass.info.answer ? "text-ink" : "text-ink-3")}>
                <span className="font-semibold">{student.firstName}:</span> {pass.info.answer ?? "Waiting for an answer…"}
              </div>
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={out >= policy.destinationMax ? "crit" : "neutral"}>
              {out} of {policy.destinationMax} passes at {dest.shortName}
            </Badge>
            {facility && caps.seeOccupancy && <LevelBadge level={facility.level} />}
            <Badge tone="muted" icon={Clock3}>
              {policy.timeLimitMin} min · {policy.controlling.level === "school" ? "school default" : policy.controlling.title}
            </Badge>
            <Badge tone={taken >= 3 ? "warn" : "muted"}>
              {taken} {taken === 1 ? "pass" : "passes"} today{last ? ` · last ${formatClock(last.startedAt!)}` : ""}
            </Badge>
          </div>
          <div className="tabular mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
            <span>Requested {formatClock(pass.requestedAt)} ({formatRelative(pass.requestedAt, now)})</span>
            <span aria-hidden>·</span>
            <span>If approved now, due back by {formatClock(deadline)}</span>
            <span aria-hidden>·</span>
            <span>Expires in {formatTimer(Math.max(0, expiresIn))}</span>
          </div>
          {policy.approvalBlocks.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-[13px] text-warn-ink">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {policy.approvalBlocks.map((b) => b.message).join(" ")} Approval needs an audited override.
            </p>
          )}
          {pass.urgent && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-crit-ink">
              <Siren className="size-4" aria-hidden /> Urgent request
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex justify-end border-t border-line pt-3">
        <PassActions pass={pass} size="sm" showDetails />
      </div>
    </div>
  );
}
