"use client";

import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock3,
  DoorOpen,
  HeartHandshake,
  Hourglass,
  Info,
  Lock,
  Send,
  ShieldCheck,
  Siren,
  TicketPlus,
  Timer,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type CSSProperties } from "react";
import { DestinationAvailability, GroupHeading, GroupRow } from "@/components/destination";
import { DigitalPass, DestinationIcon, PassHistoryTable, PendingRequestCard } from "@/components/passes";
import { Select } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, PageHeader, PassStatusBadge, Segmented, StatTile, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, isSameDay } from "@/lib/format";
import { currentPassFor, displayStatus, elapsedMs, latestPassFor, type PassDisplayStatus } from "@/lib/passes";
import { EXCEPTION_META, activeExceptions, exceptionSummary, isClosureBlock, resolvePolicy } from "@/lib/policy";
import { PERIOD_CATEGORY_LABEL, activeSchedule, blockAt, formatMinuteOfDay } from "@/lib/schedule";
import { DESTINATIONS, FACILITIES, PERSONA, REASONS, classLine, currentTeachers, findTeacher, getDestination, getFacility, getStudent, getTeacher, placeGroups } from "@/lib/school";
import type { Destination, PeriodCategory, View } from "@/lib/types";
import { bathroomDecision, type AutoDecision } from "@/lib/auto-approval";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities, useNow, useSession } from "@/state/demo";
import { clearPrefillDestination, peekPrefillDestination, setPrefillDestination } from "@/state/prefill";
import { ActiveAnnouncements } from "@/views/announcements";
import { Greeting, KIND_COLOR, SectionTitle } from "@/components/board";

type Nav = { onNavigate: (v: View) => void };
const URGENT_REASONS = ["Feeling unwell", "Health need", "Emergency"];

function useStudentContext() {
  const { state } = useDemo();
  const now = useNow();
  const student = getStudent(PERSONA.studentId);
  return { state, now, student };
}

/**
 * Whose class the student is in. They say so when it isn't their homeroom, and
 * this browser remembers it until the period ends. Their teacher sees the
 * request, so a wrong answer is noticed.
 */
function useCurrentClass() {
  const { state, now, student } = useStudentContext();
  const key = `realpass-class-${student.id}`;
  const period = `${new Date(now).toISOString().slice(0, 10)} ${blockAt(now).id}`;
  const [said, setSaid] = useState<{ period: string; teacherId: string } | null>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  });
  const teacher = (said?.period === period ? findTeacher(said.teacherId) : undefined) ?? findTeacher(student.teacherId);
  const choose = (teacherId: string) => {
    const next = { period, teacherId };
    setSaid(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private window: remembered until the page closes */
    }
  };
  const substitute = state.coverage.find((c) => c.teacherId === teacher?.id)?.substitute;
  return { teacher: teacher?.left ? undefined : teacher, substitute, choose };
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export function StudentDashboard({ onNavigate }: Nav) {
  const { actions } = useDemo();
  const { state, now, student } = useStudentContext();
  const { teacher, substitute } = useCurrentClass();
  const session = useSession();
  const current = currentPassFor(state, student.id);
  const latest = latestPassFor(state, student.id);
  const today = state.passes.filter((p) => p.studentId === student.id && isSameDay(p.requestedAt, now)).sort((a, b) => b.requestedAt - a.requestedAt);
  const places = placeGroups(DESTINATIONS.filter((d) => state.settings.policies[d.id]?.enabled));
  const bathrooms = places.filter((g) => g.key !== "other");
  const others = places.filter((g) => g.key === "other");
  const pick = (id: string) => {
    setPrefillDestination(id);
    onNavigate("request-pass");
  };

  return (
    <>
      <Greeting name={student.firstName} line={teacher ? classLine(teacher, substitute) : state.settings.general.schoolName} />

      {current?.status === "active" && (
        <div className="max-w-3xl">
          <DigitalPass pass={current} />
        </div>
      )}
      {current?.status === "pending" && (
        <div className="max-w-3xl">
          <PendingRequestCard
            pass={current}
            onSwitchToTeacher={
              session.canSwitchRole
                ? () => {
                    actions.setRole("teacher");
                    onNavigate("dashboard");
                  }
                : undefined
            }
          />
        </div>
      )}
      {!current && (
        <section aria-label="Request a pass">
          {latest && latest.requestedAt >= state.sessionStart && <OutcomeNotice passId={latest.id} onNavigate={onNavigate} />}
          <SectionTitle>Where do you need to go?</SectionTitle>
          <div className="space-y-5">
            <div className="grid gap-5 xl:grid-cols-(--groups) xl:gap-3" style={{ "--groups": bathrooms.map((g) => `minmax(0,${Math.max(1.4, g.places.length)}fr)`).join(" ") } as CSSProperties}>
              {bathrooms.map((g) => (
                <section key={g.key} aria-label={g.label} className="rounded-2xl border border-line-strong bg-white p-3">
                  <GroupHeading>{g.label}</GroupHeading>
                  <div className="grid grid-cols-3 gap-2 xl:grid-cols-(--tiles)" style={{ "--tiles": `repeat(${g.places.length}, minmax(0,1fr))` } as CSSProperties}>
                    {g.places.map((d) => (
                      <DestinationTile key={d.id} d={d} onPick={() => pick(d.id)} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
            {others.map((g) => (
              <section key={g.key} aria-label={g.label}>
                <GroupHeading>{g.label}</GroupHeading>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
                  {g.places.map((d) => (
                    <DestinationTile key={d.id} d={d} onPick={() => pick(d.id)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
          <button type="button" onClick={() => onNavigate("request-pass")} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-crit-ink hover:underline">
            <Siren className="size-4" aria-hidden /> Feeling unwell or an emergency? Get urgent access
          </button>
        </section>
      )}

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card
          title="Today's passes"
          subtitle={`${today.length} ${today.length === 1 ? "pass" : "passes"} so far today`}
          action={
            <Button variant="ghost" size="sm" icon={ClipboardList} onClick={() => onNavigate("pass-history")}>
              History
            </Button>
          }
        >
          {today.length ? (
            <ul className="divide-y divide-line">
              {today.map((p) => {
                const d = getDestination(p.destinationId);
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                    <span className="grid size-9 place-items-center rounded-full text-white" style={{ background: KIND_COLOR[d.kind].bg }}>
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
        <div className="min-w-0 space-y-6">
          <ActiveAnnouncements audience="students" compact />
          <Card
            title="Good to know"
            icon={Info}
            action={
              <Button size="sm" variant="ghost" onClick={() => onNavigate("guidelines")}>
                All rules
              </Button>
            }
          >
            <ul className="space-y-2 text-[13px] text-ink-2">
              <li>• One pass at a time. {state.settings.permissions.studentSelfReturn ? "Tap “I’m back in class” when you return." : "Your teacher ends your pass when you are back."}</li>
              <li>• Requests expire after {state.settings.pendingExpiryMinutes} minutes without an answer.</li>
              <li>• Urgent access for health or safety is never blocked by ordinary limits.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Explains, before sending, whether a bathroom request will be approved automatically. */
function AutoApprovalNotice({ decision, approver }: { decision: AutoDecision; approver: string }) {
  const tone = decision.kind === "approve" ? "border-good/40 bg-good-bg/60" : decision.kind === "wait" ? "border-crit/30 bg-crit-bg/50" : "border-warn/50 bg-warn-bg/60";
  const title = decision.kind === "approve" ? "Approved automatically when you send it" : decision.kind === "wait" ? "This bathroom is full right now" : `Goes to ${approver} to decide`;
  return (
    <div role="status" className={cx("mt-4 flex items-start gap-3 rounded-xl border p-3.5 text-sm", tone)}>
      {decision.kind === "approve" ? <CircleCheck className="mt-0.5 size-5 shrink-0 text-good-ink" aria-hidden /> : <Info className="mt-0.5 size-5 shrink-0 text-warn-ink" aria-hidden />}
      <div>
        <p className="font-semibold text-ink">{title}</p>
        <p className="text-ink-2">{decision.kind === "approve" ? decision.note.replace(/^Approved automatically: a/, "A") : decision.note}</p>
      </div>
    </div>
  );
}

/** Boys', girls' and all-gender bathrooms look different at a glance. The words say it too. */
const BATHROOM_COLOR: Record<NonNullable<Destination["gender"]>, string> = { boys: "#2563eb", girls: "#0e7490", neutral: "#1e3a8a" };
const BATHROOM_WORD: Record<NonNullable<Destination["gender"]>, string> = { boys: "Boys'", girls: "Girls'", neutral: "All-gender" };

/** One big destination tile on the student home. First click of the three-click request. */
function DestinationTile({ d, onPick }: { d: Destination; onPick: () => void }) {
  const { state, now, student } = useStudentContext();
  const policy = state.settings.policies[d.id];
  const closed = policy.status !== "available";
  const color = closed ? "#6b768c" : d.gender ? BATHROOM_COLOR[d.gender] : KIND_COLOR[d.kind].bg;
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`${d.name}${closed ? ", closed" : ""}. Request a pass`}
      className="group flex min-w-0 flex-col items-center rounded-2xl px-2 py-4 text-center text-white shadow-[0_2px_6px_rgba(16,37,79,0.12)] transition-transform hover:-translate-y-0.5"
      style={{ background: color }}
    >
      <span className="grid size-14 place-items-center rounded-full bg-white shadow-sm" style={{ color }}>
        <DestinationIcon id={d.id} className="size-7" />
      </span>
      <span className="mt-3 w-full truncate text-[15px] font-bold">{d.gender ? BATHROOM_WORD[d.gender] : d.shortName}</span>
      <span className="text-[13px] text-white/90">
        {d.kind === "bathroom" && (
          <>
            <span className="max-sm:block">Floor {d.floor}</span>
            <span className="max-sm:hidden"> · </span>
          </>
        )}
        {resolvePolicy(state, student.id, d.id, now).timeLimitMin} min
      </span>
      <span className="mt-2 max-w-full rounded-2xl bg-white px-2.5 py-1 max-sm:px-1.5">
        <DestinationAvailability id={d.id} centered />
      </span>
    </button>
  );
}

function OutcomeNotice({ passId, onNavigate }: { passId: string; onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const p = state.passes.find((x) => x.id === passId);
  if (!p) return null;
  const d = getDestination(p.destinationId);
  const who = p.decidedByName ?? getTeacher(p.teacherId).displayName;
  const when = formatRelative(p.decidedAt ?? p.endedAt ?? p.requestedAt, now);
  if (p.status === "denied") {
    return (
      <div className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-crit/30 bg-crit-bg/60 p-4">
        <CircleX className="mt-0.5 size-5 shrink-0 text-crit-ink" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink">
            {who} denied your request for the {d.name.toLowerCase()} ({when})
          </p>
          {p.denialReason && <p className="mt-0.5 text-ink-2">“{p.denialReason}”</p>}
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setPrefillDestination(d.id);
            onNavigate("request-pass");
          }}
        >
          Request again
        </Button>
      </div>
    );
  }
  if (p.status === "expired") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-canvas p-4 text-sm">
        <Clock3 className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
        <p className="text-ink-2">Your request for the {d.name.toLowerCase()} expired {when} without a response. You can send a new one.</p>
      </div>
    );
  }
  if (p.status === "returned") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-xl border border-good/25 bg-good-bg/60 p-4 text-sm">
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-good-ink" aria-hidden />
        <p className="text-ink-2">
          <span className="font-semibold text-ink">Welcome back.</span> Your pass to the {d.name.toLowerCase()} ended after {formatMinutes(elapsedMs(p, now) / 60_000)}.
          {p.returnVerified === false
            ? ` Your teacher will confirm you are back. That's a normal step and nothing you need to do.`
            : p.endedBy === "student" && p.confirmedBy
              ? ` ${p.confirmedBy} confirmed your return.`
              : ""}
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
  const { state, now, student } = useStudentContext();
  const { teacher, substitute, choose } = useCurrentClass();
  const session = useSession();
  const facilities = useFacilities();
  const caps = useCapabilities();
  const current = currentPassFor(state, student.id);
  const [destId, setDestId] = useState<string | null>(() => peekPrefillDestination());
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [urgent, setUrgent] = useState(false);
  const approver = substitute ? `${substitute} (substitute)` : (teacher?.displayName ?? "your teacher");

  useEffect(() => clearPrefillDestination(), []);

  const offered = DESTINATIONS.filter((d) => state.settings.policies[d.id]?.enabled);
  const policies = useMemo(() => Object.fromEntries(offered.map((d) => [d.id, resolvePolicy(state, student.id, d.id, now, { teacherId: teacher?.id })])), [offered, state, student.id, teacher?.id, now]);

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

  const dest = destId && policies[destId] ? getDestination(destId) : null;
  const policy = dest ? policies[dest.id] : null;
  const closure = policy?.requestBlocks.find(isClosureBlock);
  const routineBlocks = policy?.requestBlocks.filter((b) => !isClosureBlock(b)) ?? [];
  const facility = dest?.facilityId ? facilities[dest.facilityId] : undefined;
  const quietest = FACILITIES.map((m) => facilities[m.id])
    .filter((f) => state.settings.policies[f.id]?.status === "available" && state.settings.policies[f.id]?.enabled)
    .filter((f) => {
      const g = getDestination(f.id).gender;
      return !dest?.gender || g === dest.gender || g === "neutral";
    })
    .sort((a, b) => a.utilization - b.utilization)[0];
  const suggestAlt = caps.seeOccupancy && facility && quietest && facility.level !== "normal" && quietest.id !== facility.id && quietest.level === "normal";
  const reasons = dest ? (urgent ? URGENT_REASONS : REASONS[dest.kind]) : [];
  const blockedForRoutine = !urgent && routineBlocks.length > 0;
  // Bathrooms: preview the occupancy-based automatic approval before sending.
  const autoDecision =
    dest && policy && !urgent && !policy.accommodation && !closure && !blockedForRoutine
      ? bathroomDecision(state.settings, policy, dest.id, facility ? { inside: facility.occupancy, capacity: facility.capacity, accuracy: facility.confidence.level } : undefined)
      : null;
  const mustWait = autoDecision?.kind === "wait";
  const canSend = !!teacher && !!dest && !!reason && !closure && !blockedForRoutine && !mustWait;
  const secs = state.settings.autoDecideSeconds;
  const instant = urgent || policy?.accommodation || (autoDecision ? autoDecision.kind === "approve" : policy?.approval === "auto" && policy.approvalBlocks.length === 0);

  const submit = () => {
    if (!dest || !reason || !canSend) return;
    actions.requestPass(dest.id, reason, note, urgent, teacher.id);
    onNavigate("dashboard");
  };

  return (
    <>
      <PageHeader title="Request a Pass" description={teacher ? "Your request goes to the teacher you are with now." : "First say whose class you are in. Your request goes to them."} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <div className={cx("flex flex-wrap items-center gap-3 rounded-2xl border p-4", urgent ? "border-crit/40 bg-crit-bg/50" : "border-line bg-white")}>
            <Siren className={cx("size-5 shrink-0", urgent ? "text-crit-ink" : "text-ink-3")} aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-ink">Do you need to go right now?</p>
              <p className="text-ink-2">Urgent access starts your pass immediately and tells your teacher. Ordinary limits never block it.</p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
              <input
                type="checkbox"
                checked={urgent}
                onChange={(e) => {
                  setUrgent(e.target.checked);
                  setReason(null);
                }}
                className="size-5 accent-[var(--color-crit)]"
              />
              Urgent
            </label>
          </div>

          <div className={cx("flex flex-wrap items-center gap-3 rounded-2xl border p-4", teacher ? "border-line bg-white" : "border-warn/50 bg-warn-bg/60")}>
            <DoorOpen className="size-5 shrink-0 text-ink-3" aria-hidden />
            <label htmlFor="my-class" className="text-sm font-semibold text-ink">
              Whose class are you in right now?
            </label>
            <Select id="my-class" value={teacher?.id ?? ""} onChange={(e) => choose(e.target.value)} className="h-10 min-w-0 flex-1 basis-56">
              {!teacher && <option value="">Choose your teacher</option>}
              {currentTeachers()
                .sort((a, b) => a.displayName.replace(/^\S+ /, "").localeCompare(b.displayName.replace(/^\S+ /, "")))
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {classLine(t)}
                  </option>
                ))}
            </Select>
          </div>

          <Card title="1. Choose a destination">
            <div role="radiogroup" aria-label="Destination" className="space-y-5">
              {placeGroups(offered).map((g) => (
                <div key={g.key}>
                  <GroupHeading>{g.label}</GroupHeading>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {g.places.map((d) => {
                      const selected = d.id === destId;
                      const pol = policies[d.id];
                      const closed = pol.requestBlocks.some(isClosureBlock);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-disabled={closed}
                          onClick={() => {
                            setDestId(d.id);
                            if (!dest || getDestination(d.id).kind !== dest.kind) setReason(null);
                          }}
                          className={cx(
                            "flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors",
                            selected ? "border-brand-600 bg-brand-50 ring-2 ring-brand-600/20" : closed ? "border-line bg-canvas/70" : "border-line bg-white hover:border-brand-300",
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
                          <DestinationAvailability id={d.id} showLimit limitMin={pol.timeLimitMin} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {closure && (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-crit/30 bg-crit-bg/60 p-3.5 text-sm text-ink">
                <Lock className="mt-0.5 size-4 shrink-0 text-crit-ink" aria-hidden /> {closure.message} Please choose another destination{urgent ? " or tell any staff member right away" : ""}.
              </p>
            )}
            {!closure && routineBlocks.length > 0 && (
              <div className={cx("mt-4 rounded-xl border p-3.5 text-sm", urgent ? "border-line bg-canvas text-ink-2" : "border-warn/50 bg-warn-bg/60 text-ink")}>
                {routineBlocks.map((b) => (
                  <p key={b.code}>{b.message}</p>
                ))}
                {policy?.opensAt && <p className="mt-1 text-ink-2">Routine requests open at {formatClock(policy.opensAt)}.</p>}
                <p className="mt-1 text-ink-2">{urgent ? "Urgent access is not affected by this rule." : "If you feel unwell or it's an emergency, turn on urgent access above."}</p>
              </div>
            )}
            {autoDecision && <AutoApprovalNotice decision={autoDecision} approver={approver} />}
            {suggestAlt && dest && !closure && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-warn/50 bg-warn-bg/60 p-3.5 text-sm">
                <Info className="size-5 shrink-0 text-warn-ink" aria-hidden />
                <p className="min-w-0 flex-1 text-ink-2">
                  The {dest.name.toLowerCase()} is {facility!.level} right now. The {getFacility(quietest.id).name.toLowerCase()} is quieter.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setDestId(quietest.id)}>
                  Switch to {getDestination(quietest.id).shortName}
                </Button>
              </div>
            )}
          </Card>

          <Card title="2. Select a reason" subtitle={dest ? undefined : "Choose a destination first."}>
            {dest ? (
              <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-2">
                {reasons.map((r) => (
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
              <span className="text-sm font-semibold text-ink">
                Note for your teacher <span className="font-normal text-ink-3">(optional)</span>
              </span>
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
                  <dd className="text-right font-semibold text-ink">{policy ? `${policy.timeLimitMin} min` : "—"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Approval</dt>
                  <dd className="text-right font-semibold text-ink">{!policy ? "—" : urgent ? "Starts immediately (urgent)" : policy.accommodation ? "Starts immediately (accommodation)" : instant ? "Automatic" : approver}</dd>
                </div>
                {policy && policy.dailyLimit != null && !urgent && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-3">Today</dt>
                    <dd className="text-right font-semibold text-ink">
                      {policy.routinePassesToday} of {policy.dailyLimit} passes
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-3">Requested at</dt>
                  <dd className="tabular text-right font-semibold text-ink">{formatClock(now)}</dd>
                </div>
              </dl>
              <Button className="mt-5 w-full" size="lg" variant={urgent ? "danger" : "primary"} icon={urgent ? Siren : Send} disabled={!canSend} onClick={submit}>
                {urgent ? "Start urgent pass" : "Send request"}
              </Button>
              {!canSend && (
                <p className="mt-2 text-center text-xs text-ink-3">
                  {!teacher
                    ? "Choose whose class you are in first."
                    : closure
                      ? "This destination is closed."
                      : blockedForRoutine
                      ? `${routineBlocks[0].message} Turn on urgent access if you need to go now.`
                      : mustWait
                        ? "This bathroom is full right now. Pick another one or try again in a few minutes."
                        : "Choose a destination and a reason to continue."}
                </p>
              )}
            </Card>
            {policy?.accommodation && (
              <div className="flex items-start gap-3 rounded-xl border border-brand-200 bg-brand-50/60 p-4 text-[13px] text-ink-2">
                <HeartHandshake className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
                Your approved accommodation applies. Your pass starts as soon as you send it.
              </div>
            )}
            {session.demo && (<div className="rounded-xl border border-line bg-white p-4 text-[13px] text-ink-2">
              <Badge tone="brand" className="mb-2">
                Demo behavior
              </Badge>
              <p>
                {secs > 0
                  ? `A simulated teacher answers routine requests after ${secs} seconds. To decide it yourself, switch to the Teacher role before then.`
                  : "Simulated teacher responses are off. Switch to the Teacher role to approve or deny."}{" "}
                You can change this in Settings.
              </p>
            </div>)}
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

type HistoryRange = "today" | "week" | "all";
type HistoryStatus = "all" | "completed" | "not-granted";

export function StudentHistoryView({ onNavigate }: Nav) {
  const { state, now, student } = useStudentContext();
  const [range, setRange] = useState<HistoryRange>("all");
  const [status, setStatus] = useState<HistoryStatus>("all");
  const mine = state.passes.filter((p) => p.studentId === student.id).sort((a, b) => b.requestedAt - a.requestedAt);
  const inRange = mine.filter((p) => (range === "today" ? isSameDay(p.requestedAt, now) : range === "week" ? p.requestedAt >= now - 7 * 86_400_000 : true));
  const filtered = inRange.filter((p) => {
    if (status === "all") return true;
    const s: PassDisplayStatus = displayStatus(p, now, state.settings);
    return status === "completed" ? s === "returned" || s === "unverified" : s === "denied" || s === "expired" || s === "cancelled";
  });
  const completed = inRange.filter((p) => p.status === "returned");
  const avg = completed.length ? completed.reduce((a, p) => a + elapsedMs(p, now), 0) / completed.length / 60_000 : 0;
  const notGranted = inRange.filter((p) => p.status === "denied" || p.status === "expired").length;

  return (
    <>
      <PageHeader
        title="Pass History"
        description="Every pass you have requested: where you went, when it was requested, approved and returned, and how it ended."
        actions={
          <Button icon={TicketPlus} onClick={() => onNavigate("request-pass")}>
            Request a pass
          </Button>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented<HistoryRange>
          label="Date range"
          value={range}
          onChange={setRange}
          options={[
            { value: "today", label: "Today" },
            { value: "week", label: "Last 7 days" },
            { value: "all", label: "All" },
          ]}
        />
        <Segmented<HistoryStatus>
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "All statuses" },
            { value: "completed", label: "Completed" },
            { value: "not-granted", label: "Not granted" },
          ]}
        />
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatTile label="Passes in range" value={inRange.length} icon={CalendarDays} />
        <StatTile label="Average pass duration" value={formatMinutes(avg)} sub="Completed passes, approval to return" icon={Timer} />
        <StatTile label="Denied or expired" value={notGranted} icon={CircleX} tone="warn" />
      </div>
      <Card title="Your passes" subtitle={`${filtered.length} shown · most recent first`}>
        {filtered.length ? (
          <PassHistoryTable passes={filtered} detailed />
        ) : (
          <EmptyState icon={ClipboardList} title="No passes match" body="Try a longer date range or another status." />
        )}
        <p className="mt-3 text-xs text-ink-3">
          Duration is the time from approval until the pass ended. “Awaiting confirmation” means your teacher has not yet confirmed you are back, a routine
          record-keeping step.
        </p>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Guidelines                                                          */
/* ------------------------------------------------------------------ */

export function GuidelinesView({ onNavigate }: Nav) {
  const { state, now, student } = useStudentContext();
  const s = state.settings;
  const offered = DESTINATIONS.filter((d) => s.policies[d.id]?.enabled);
  const exceptions = activeExceptions(state, student.id, now).filter((e) => EXCEPTION_META[e.kind].supportive);
  const sample = resolvePolicy(state, student.id, offered[0]?.id ?? "b1-boys", now);
  const schedule = activeSchedule();
  const cats: PeriodCategory[] = ["first", "morning", "lunch", "afternoon", "passing", "dismissal"];

  return (
    <>
      <PageHeader title="Guidelines" description="How passes work at your school today. Rules come from the school, your grade and any plan you have, in that order." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Card title="Destinations and time limits" subtitle="Your limits, including any grade-level or individual adjustments">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="text-left text-xs text-ink-3">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Destination</th>
                    <th className="py-2 pr-3 font-semibold">Time limit</th>
                    <th className="py-2 pr-3 font-semibold">Approval</th>
                    <th className="py-2 font-semibold">Availability</th>
                  </tr>
                </thead>
                <tbody>
                  {placeGroups(offered).map((g) => (
                    <Fragment key={g.key}>
                      <GroupRow label={g.label} colSpan={4} className="px-2" />
                      {g.places.map((d) => {
                        const p = resolvePolicy(state, student.id, d.id, now);
                        return (
                          <tr key={d.id} className="border-t border-line">
                            <td className="py-2.5 pr-3 font-medium text-ink">
                              <span className="inline-flex items-center gap-2">
                                <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                                {d.name}
                              </span>
                            </td>
                            <td className="tabular py-2.5 pr-3 text-ink">{p.timeLimitMin} min</td>
                            <td className="py-2.5 pr-3 text-ink-2">{p.accommodation ? "Starts immediately" : p.approval === "auto" ? "Automatic" : "Teacher"}</td>
                            <td className="py-2.5">
                              <DestinationAvailability id={d.id} />
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Rules" icon={ShieldCheck}>
            <ul className="space-y-2.5 text-sm text-ink-2">
              <li>• One pass at a time. Return or cancel your current pass before requesting another.</li>
              <li>• Requests expire after {s.pendingExpiryMinutes} minutes without a response.</li>
              <li>
                • Building hours: {formatMinuteOfDay(s.general.operatingStart)} to {formatMinuteOfDay(s.general.operatingEnd)}.
              </li>
              <li>
                • Up to {sample.classLimit} students from your class can be out at once, and up to {s.maxSchoolwidePasses} across the school.
              </li>
              {sample.dailyLimit != null && <li>• Up to {sample.dailyLimit} routine passes per day for your grade.</li>}
              <li>• You get a reminder {s.escalation.reminderBeforeMin} minutes before your time is up.</li>
              <li>• {s.permissions.studentSelfReturn ? "Tap “I’m back in class” when you return. Your teacher then confirms it." : "Your teacher ends your pass when you are back in the room."}</li>
              <li className="font-medium text-ink">• Urgent access for health or safety is never blocked by these limits. Only a closed destination redirects you.</li>
            </ul>
          </Card>

          <Card title={`When passes are available · ${schedule.name}`} subtitle="Rules follow the bell schedule">
            <ul className="divide-y divide-line text-sm">
              {cats.map((c) => {
                const r = s.periodRules[c];
                const parts = [
                  r.mode === "auto-approve" ? "Approved automatically" : r.mode === "urgent-only" ? "Urgent requests only" : "Teacher approval",
                  r.noPassFirstMin ? `none in the first ${r.noPassFirstMin} min` : "",
                  r.noPassLastMin ? `none in the last ${r.noPassLastMin} min` : "",
                ].filter(Boolean);
                return (
                  <li key={c} className="flex flex-wrap justify-between gap-2 py-2.5">
                    <span className="font-medium text-ink">{PERIOD_CATEGORY_LABEL[c]}</span>
                    <span className="text-ink-2">{parts.join(" · ")}</span>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {schedule.periods.map((p) => (
                <Badge key={p.id} tone="muted">
                  {p.short} {formatMinuteOfDay(p.start)}–{formatMinuteOfDay(p.end)}
                </Badge>
              ))}
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <ActiveAnnouncements audience="students" />
          <Card title="Your plan" icon={HeartHandshake}>
            {exceptions.length ? (
              <ul className="space-y-2 text-sm">
                {exceptions.map((e) => (
                  <li key={e.id} className="rounded-xl bg-brand-50/60 px-3 py-2">
                    <span className="font-semibold text-ink">{exceptionSummary(e)}</span>
                    <p className="text-[13px] text-ink-2">{EXCEPTION_META[e.kind].description}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">No individual adjustments on file. Talk to your counselor if you need one.</p>
            )}
          </Card>
          <Button variant="secondary" icon={TicketPlus} className="w-full" onClick={() => onNavigate("request-pass")}>
            Request a pass
          </Button>
        </div>
      </div>
    </>
  );
}
