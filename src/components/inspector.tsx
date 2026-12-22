"use client";

import { ArrowRight, CircleCheck, Layers, Plus } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { formatClock, formatMinutes, formatShortDay, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs } from "@/lib/passes";
import { EXCEPTION_META, classLimitFor, exceptionState, exceptionSummary, passLimitMin, resolvePolicy, thresholds } from "@/lib/policy";
import { DESTINATIONS, KIND_LABEL, PERSONA, bathroomsFor, classLine, currentStudents, findTeacher, floorShort, getDestination, getStudent, getTeacher, studentName } from "@/lib/school";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useFacilities, useNow, useSession } from "@/state/demo";
import { navigateTo } from "@/state/router";
import { PlaceOptions } from "./destination";
import { ExceptionForm } from "./exception-form";
import { Drawer, Select, useConfirm, useToast } from "./overlay";
import { OpsStatusBadge, PassActions } from "./pass-actions";
import { DestinationIcon } from "./passes";
import { StudentRecords } from "./student-records";
import { Avatar, Badge, Button, FloorDot, LevelBadge, PassStatusBadge, cx } from "./ui";

export type InspectTarget = { kind: "student" | "pass" | "teacher" | "destination"; id: string };

const InspectorContext = createContext<{ open: (t: InspectTarget) => void; close: () => void } | null>(null);

export function useInspector() {
  const ctx = useContext(InspectorContext);
  if (!ctx) throw new Error("useInspector must be used inside <InspectorProvider>");
  return ctx;
}

export function InspectorProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<InspectTarget[]>([]);
  const open = useCallback((t: InspectTarget) => setStack((s) => [...s.slice(-4), t]), []);
  const close = useCallback(() => setStack([]), []);
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const value = useMemo(() => ({ open, close }), [open, close]);
  const target = stack[stack.length - 1];
  return (
    <InspectorContext.Provider value={value}>
      {children}
      {target && <InspectorDrawer key={`${target.kind}:${target.id}`} target={target} onClose={close} onBack={stack.length > 1 ? back : undefined} />}
    </InspectorContext.Provider>
  );
}

function InspectorDrawer({ target, onClose, onBack }: { target: InspectTarget; onClose: () => void; onBack?: () => void }) {
  const { state } = useDemo();
  let title: ReactNode = "";
  let subtitle: ReactNode = null;
  let body: ReactNode = null;
  if (target.kind === "student") {
    const s = getStudent(target.id);
    title = `${s.firstName} ${s.lastName}`;
    subtitle = `Grade ${s.grade} · ${classLine(findTeacher(s.teacherId))}`;
    body = <StudentPanel id={target.id} />;
  } else if (target.kind === "pass") {
    const p = state.passes.find((x) => x.id === target.id);
    title = p ? `Pass ${p.id}` : "Pass";
    subtitle = p ? `${studentName(p.studentId)} · ${getDestination(p.destinationId).name}` : "This pass is no longer on record here";
    body = p ? <PassPanel id={target.id} /> : null;
  } else if (target.kind === "teacher") {
    const t = getTeacher(target.id);
    title = t.displayName;
    subtitle = `${t.subject} · ${t.room} · Floor ${t.floor}`;
    body = <TeacherPanel id={target.id} />;
  } else {
    const d = getDestination(target.id);
    title = d.name;
    subtitle = `${KIND_LABEL[d.kind]} · ${d.location}`;
    body = <DestinationPanel id={target.id} onClose={onClose} />;
  }
  return (
    <Drawer
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        onBack && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            ← Back
          </Button>
        )
      }
    >
      {body}
    </Drawer>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className="text-right font-medium text-ink">{children}</dd>
    </div>
  );
}

/* ------------------------------- Student ------------------------------- */

function StudentPanel({ id }: { id: string }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const caps = useCapabilities();
  const confirm = useConfirm();
  const toast = useToast();
  const inspector = useInspector();
  const session = useSession();
  const s = getStudent(id);
  const usable = bathroomsFor(id);
  const floorBath = usable.find((b) => getDestination(b).floor === findTeacher(s.teacherId)?.floor) ?? usable[0] ?? DESTINATIONS[0].id;
  const [destId, setDestId] = useState(floorBath);
  const [adding, setAdding] = useState(false);
  const policy = resolvePolicy(state, id, destId, now);
  const passes = state.passes.filter((p) => p.studentId === id).sort((a, b) => b.requestedAt - a.requestedAt);
  const current = passes.find((p) => p.status === "pending" || p.status === "active" || (p.status === "returned" && p.returnVerified === false));
  const exceptions = state.exceptions.filter((e) => e.studentId === id);

  return (
    <>
      {current && (
        <Section title="Current pass">
          <div className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="text-sm font-semibold text-ink hover:underline" onClick={() => inspector.open({ kind: "pass", id: current.id })}>
                {getDestination(current.destinationId).name} · {current.reason}
              </button>
              <div className="flex gap-1.5">
                <PassStatusBadge status={displayStatus(current, now, state.settings)} />
                <OpsStatusBadge pass={current} />
              </div>
            </div>
            <div className="mt-3">
              <PassActions pass={current} />
            </div>
          </div>
        </Section>
      )}

      <Section title="Which rule applies?">
        <div className="mb-3 flex items-center gap-2">
          <span className="text-[13px] text-ink-3">For a pass to</span>
          <Select value={destId} onChange={(e) => setDestId(e.target.value)} className="h-9 w-auto" aria-label="Destination for policy check">
            <PlaceOptions />
          </Select>
        </div>
        <InheritanceStack policy={policy} />
        <dl className="mt-3 rounded-xl bg-canvas px-3 py-1">
          <Row label="Effective time limit">{policy.timeLimitMin} min</Row>
          <Row label="Approval">{policy.accommodation ? "Starts immediately (accommodation)" : policy.approval === "auto" ? "Automatic" : "Teacher approval"}</Row>
          <Row label="Routine passes today">
            {policy.routinePassesToday}
            {policy.dailyLimit != null ? ` of ${policy.dailyLimit}` : " · no daily limit"}
          </Row>
        </dl>
        {(policy.requestBlocks.length > 0 || policy.approvalBlocks.length > 0) && (
          <ul className="mt-3 space-y-1 text-[13px] text-warn-ink">
            {[...policy.requestBlocks, ...policy.approvalBlocks].map((b) => (
              <li key={b.code}>• {b.message}</li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-ink-3">Urgent requests are never blocked by these limits, only by a closed destination.</p>
      </Section>

      <Section
        title="Student exceptions"
        action={
          caps.manageExceptions && (
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => setAdding(true)}>
              Add
            </Button>
          )
        }
      >
        {exceptions.length ? (
          <ul className="space-y-2">
            {exceptions.map((e) => {
              const st = exceptionState(e, now);
              return (
                <li key={e.id} className="rounded-xl border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{exceptionSummary(e)}</span>
                    <Badge tone={st === "active" ? "good" : st === "scheduled" ? "brand" : "muted"}>{st[0].toUpperCase() + st.slice(1)}</Badge>
                  </div>
                  <p className="mt-1 text-[13px] text-ink-2">{e.reason}</p>
                  <p className="mt-1 text-xs text-ink-3">
                    By {e.authorizedBy} · from {formatShortDay(e.effectiveFrom)}
                    {e.expiresAt ? ` · until ${formatShortDay(e.expiresAt)}` : " · no end date"}
                    {e.reviewAt ? ` · review ${formatShortDay(e.reviewAt)}` : ""}
                  </p>
                  {st === "active" && caps.manageExceptions && (caps.role === "admin" || e.kind !== "accommodation") && (
                    <Button
                      className="mt-2"
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const r = await confirm({
                          title: `Revoke ${EXCEPTION_META[e.kind].label.toLowerCase()}?`,
                          confirmLabel: "Revoke",
                          tone: "danger",
                          reason: { label: "Reason", required: true, suggestions: ["No longer needed", "Entered in error", "Replaced by a new plan"] },
                        });
                        if (r.ok) {
                          actions.revokeException(e.id, r.reason);
                          toast("Exception revoked");
                        }
                      }}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">None on file. School and grade rules apply.</p>
        )}
      </Section>

      <Section title={`Pass history (${passes.length})`}>
        {caps.viewHistory ? (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {passes.slice(0, 12).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => inspector.open({ kind: "pass", id: p.id })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas">
                  <DestinationIcon id={p.destinationId} className="size-4 shrink-0 text-ink-3" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{getDestination(p.destinationId).name}</span>
                    <span className="tabular block text-xs text-ink-3">
                      {isSameDay(p.requestedAt, now) ? "Today" : formatShortDay(p.requestedAt)} · {formatClock(p.requestedAt)}
                      {p.startedAt && p.status !== "active" && ` · ${formatMinutes(elapsedMs(p, now) / 60_000)}`}
                    </span>
                  </span>
                  <PassStatusBadge status={displayStatus(p, now, state.settings)} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">Substitutes cannot view pass history (Settings → Permissions).</p>
        )}
        <p className="mt-2 text-xs text-ink-3">Finished bathroom passes are not listed. RealPass keeps no bathroom history of a student.</p>
      </Section>
      {caps.role === "admin" && !session.demo && (
        <Section title="Student records">
          <StudentRecords id={id} name={studentName(id)} onErased={inspector.close} />
        </Section>
      )}
      {adding && <ExceptionForm studentId={id} onClose={() => setAdding(false)} />}
    </>
  );
}

export function InheritanceStack({ policy }: { policy: ReturnType<typeof resolvePolicy> }) {
  return (
    <ol className="space-y-2">
      {[...policy.layers].reverse().map((l) => {
        const controls = l === policy.controlling;
        return (
          <li key={l.level} className={cx("rounded-xl border p-3", controls ? "border-brand-500 bg-brand-50/60" : l.applied ? "border-line bg-white" : "border-dashed border-line bg-canvas/50")}>
            <div className="flex items-center justify-between gap-2">
              <span className={cx("flex items-center gap-2 text-sm font-semibold", l.applied ? "text-ink" : "text-ink-3")}>
                <Layers className="size-4" aria-hidden />
                {l.title}
              </span>
              {controls ? <Badge tone="brand">Controls this pass</Badge> : l.applied ? <Badge tone="muted">Applies</Badge> : <Badge tone="muted">Inherits</Badge>}
            </div>
            <ul className="mt-1 space-y-0.5 pl-6 text-[13px] text-ink-2">
              {l.detail.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}

/* --------------------------------- Pass -------------------------------- */

function PassPanel({ id }: { id: string }) {
  const { state } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const p = state.passes.find((x) => x.id === id)!;
  const dest = getDestination(p.destinationId);
  const limit = passLimitMin(p, state.settings);
  const t = thresholds(limit, state.settings.escalation);
  const events: { at: number; label: string; detail?: string }[] = [{ at: p.requestedAt, label: "Requested", detail: `${p.reason}${p.note ? ` · “${p.note}”` : ""}${p.urgent ? " · urgent" : ""}` }];
  if (p.info) {
    events.push({ at: p.info.askedAt, label: `${p.info.askedBy} asked for more information`, detail: p.info.question });
    if (p.info.answeredAt) events.push({ at: p.info.answeredAt, label: "Student answered", detail: p.info.answer });
  }
  if (p.decidedAt) {
    const label =
      p.status === "denied" ? `Denied by ${p.decidedByName ?? "teacher"}` : p.status === "expired" ? "Expired without a response" : p.status === "cancelled" ? "Cancelled by the student" : `Approved by ${p.decidedByName ?? "teacher"}`;
    events.push({ at: p.decidedAt, label, detail: p.denialReason ?? (p.startedAt ? `${limit}-minute limit · ${p.policySource ?? "school default"}` : undefined) });
  }
  for (const e of p.extensions ?? []) events.push({ at: e.at, label: `Extended ${e.minutes} min by ${e.by}` });
  if (p.escalation?.approachingAt) events.push({ at: p.escalation.approachingAt, label: "Approaching time limit", detail: "Reminder sent to the teacher" });
  if (p.escalation?.overdueAt) events.push({ at: p.escalation.overdueAt, label: "Overdue", detail: "Teacher notified" });
  if (p.escalation?.unresolvedAt) events.push({ at: p.escalation.unresolvedAt, label: "Unresolved", detail: "Escalated to administrators" });
  if (p.escalation?.hold) events.push({ at: p.escalation.hold.at, label: `Follow-up alerts paused by ${p.escalation.hold.by}`, detail: p.escalation.hold.reason });
  if (p.endedAt) events.push({ at: p.endedAt, label: p.endedBy === "student" ? "Student reported they are back" : `Ended by ${p.endedBy === "admin" ? "an administrator" : "staff"}` });
  if (p.confirmedAt && p.endedBy === "student") events.push({ at: p.confirmedAt, label: `Return confirmed${p.confirmedBy ? ` by ${p.confirmedBy}` : ""}` });
  events.sort((a, b) => a.at - b.at);
  const related = state.audit.filter((e) => e.target.includes(p.id));

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-1.5">
        <PassStatusBadge status={displayStatus(p, now, state.settings)} />
        <OpsStatusBadge pass={p} />
        {p.urgent && <Badge tone="crit">Urgent access</Badge>}
        {p.accommodation && <Badge tone="brand">Accommodation</Badge>}
      </div>
      <div className="mb-6">
        <PassActions pass={p} />
      </div>
      <Section title="Summary">
        <dl className="rounded-xl bg-canvas px-3 py-1">
          <Row label="Student">
            <button type="button" className="hover:underline" onClick={() => inspector.open({ kind: "student", id: p.studentId })}>
              {studentName(p.studentId)}
            </button>
          </Row>
          <Row label="From">
            <button type="button" className="hover:underline" onClick={() => inspector.open({ kind: "teacher", id: p.teacherId })}>
              {getTeacher(p.teacherId).displayName} · {getTeacher(p.teacherId).room}
            </button>
          </Row>
          <Row label="Destination">
            <button type="button" className="hover:underline" onClick={() => inspector.open({ kind: "destination", id: dest.id })}>
              {dest.name}
            </button>
          </Row>
          <Row label="Time limit">{p.startedAt ? `${limit} min` : "—"}</Row>
          <Row label="Pass duration">{p.startedAt ? formatMinutes(elapsedMs(p, now) / 60_000) : "—"}</Row>
          {p.startedAt && p.status === "active" && (
            <Row label="Follow-up alert timing">
              {t.reminder} / {t.overdue} / {t.unresolved} min
            </Row>
          )}
          {p.coveredBy && <Row label="Supervised by">{p.coveredBy} (substitute)</Row>}
        </dl>
        <p className="mt-2 text-xs text-ink-3">Pass duration is a digital record from approval to return. It does not show where the student was.</p>
      </Section>
      <Section title="Timeline">
        <ol className="relative space-y-3 border-l border-line pl-4">
          {events.map((e, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-white bg-brand-600" aria-hidden />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{e.label}</span>
                <span className="tabular text-xs text-ink-3">{formatClock(e.at, true)}</span>
              </div>
              {e.detail && <p className="text-[13px] text-ink-2">{e.detail}</p>}
            </li>
          ))}
        </ol>
      </Section>
      {related.length > 0 && (
        <Section title="Audit entries">
          <ul className="space-y-1.5 text-[13px]">
            {related.map((e) => (
              <li key={e.id} className="rounded-lg bg-canvas px-3 py-2">
                <span className="font-semibold text-ink">{e.action}</span> · {e.actor} · {formatClock(e.at)}
                {e.reason && <div className="text-ink-2">{e.reason}</div>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/* -------------------------------- Teacher ------------------------------ */

function TeacherPanel({ id }: { id: string }) {
  const { state } = useDemo();
  const caps = useCapabilities();
  const now = useNow();
  const inspector = useInspector();
  const t = getTeacher(id);
  const roster = currentStudents().filter((s) => s.teacherId === id);
  const coverage = state.coverage.find((c) => c.teacherId === id);
  const active = state.passes.filter((p) => p.teacherId === id && p.status === "active");
  const today = state.passes.filter((p) => p.teacherId === id && isSameDay(p.requestedAt, now));
  return (
    <>
      <dl className="mb-6 rounded-xl bg-canvas px-3 py-1">
        <Row label="Classroom">
          {t.room} · {floorShort(t.floor)}
        </Row>
        <Row label="Supervision">{coverage ? `${coverage.substitute} (substitute since ${formatClock(coverage.since)})` : t.displayName}</Row>
        <Row label="Class limit">{classLimitFor(state.settings, id)} out at once</Row>
        <Row label="Out now">{active.length}</Row>
        {/* Teachers only receive who is out from other classes, so a day total would be wrong for them. */}
        {(caps.role === "admin" || id === PERSONA.teacherId) && <Row label="Passes today">{today.length}</Row>}
      </dl>
      <Section title={`Roster (${roster.length})`}>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {roster.map((s) => {
            const p = state.passes.find((x) => x.studentId === s.id && (x.status === "active" || x.status === "pending"));
            return (
              <li key={s.id}>
                <button type="button" onClick={() => inspector.open({ kind: "student", id: s.id })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas">
                  <Avatar first={s.firstName} last={s.lastName} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                    {s.firstName} {s.lastName}
                  </span>
                  {p ? <PassStatusBadge status={displayStatus(p, now, state.settings)} /> : <Badge tone="muted">In class</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
    </>
  );
}

/* ------------------------------ Destination ---------------------------- */

const STATUS_TONE = { available: "good", unavailable: "warn", closed: "crit" } as const;
const STATUS_TEXT = { available: "Available", unavailable: "Temporarily unavailable", closed: "Closed" } as const;

function DestinationPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { state } = useDemo();
  const facilities = useFacilities();
  const caps = useCapabilities();
  const inspector = useInspector();
  const d = getDestination(id);
  const p = state.settings.policies[id];
  const active = state.passes.filter((x) => x.destinationId === id && x.status === "active");
  const f = d.facilityId ? facilities[d.facilityId] : undefined;
  const atCap = active.length >= p.maxConcurrent;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FloorDot floor={d.floor} />
        <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge>
        {atCap && p.status === "available" && <Badge tone="crit">At capacity</Badge>}
        {!p.enabled && <Badge tone="muted">Not offered</Badge>}
        {f && caps.seeOccupancy && <LevelBadge level={f.level} />}
      </div>
      {p.statusReason && <p className="mb-4 rounded-xl bg-warn-bg/60 px-3 py-2 text-sm text-ink">{p.statusReason}</p>}
      <dl className="mb-6 rounded-xl bg-canvas px-3 py-1">
        <Row label="Time limit">{p.timeLimitMin} min</Row>
        <Row label="Simultaneous passes">
          {active.length} of {p.maxConcurrent}
        </Row>
        <Row label="Approval">{p.approval === "auto" ? "Automatic" : "Teacher approval"}</Row>
        {f && caps.seeOccupancy && (
          <Row label="Estimated occupancy">
            {f.occupancy} of {f.capacity} (anonymous)
          </Row>
        )}
        {p.statusUntil && <Row label="Reopens">{formatClock(p.statusUntil)}</Row>}
      </dl>
      <Section title={`Passes here now (${active.length})`}>
        {active.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {active.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => inspector.open({ kind: "pass", id: x.id })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{studentName(x.studentId)}</span>
                  <span className="tabular text-xs text-ink-3">since {formatClock(x.startedAt!)}</span>
                  <OpsStatusBadge pass={x} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-sm text-ink-3">
            <CircleCheck className="size-4 text-good-ink" aria-hidden /> No active passes to this destination.
          </p>
        )}
        {f && <p className="mt-2 text-xs text-ink-3">Pass records and anonymous occupancy counts are separate. A pass does not mean the student is inside.</p>}
      </Section>
      {caps.role === "admin" && (
        <Button
          variant="secondary"
          icon={ArrowRight}
          onClick={() => {
            onClose();
            navigateTo("building");
          }}
        >
          Manage in Building
        </Button>
      )}
    </>
  );
}
