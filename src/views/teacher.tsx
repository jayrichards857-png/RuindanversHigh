"use client";

import {
  BellRing,
  CircleCheck,
  Inbox,
  Plus,
  ShieldQuestionMark,
  UserCog,
  Users,
} from "lucide-react";
import { useState } from "react";
import { ExceptionForm } from "@/components/exception-form";
import { useInspector } from "@/components/inspector";
import { Field, Select, TextInput, useConfirm, useToast } from "@/components/overlay";
import { ApprovalCard, OPS_META, OpsStatusBadge, PassActions } from "@/components/pass-actions";
import { ActivePassRow, ElapsedBar, PassHistoryTable, PassTimer } from "@/components/passes";
import { Avatar, Badge, Button, Card, EmptyState, NumberStepper, PageHeader, PassStatusBadge, Segmented, cx } from "@/components/ui";
import { formatClock, formatMinutes, formatRelative, isSameDay } from "@/lib/format";
import { displayStatus, elapsedMs } from "@/lib/passes";
import { EXCEPTION_META, OPERATIONAL_LABEL, activeExceptions, classLimitFor, exceptionSummary, operationalStatus, passLimitMin, thresholds, type OperationalStatus } from "@/lib/policy";
import { PERSONA, STUDENTS, SUBSTITUTES, getDestination, getTeacher } from "@/lib/school";
import type { Pass, View } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useNow } from "@/state/demo";
import { ActiveAnnouncements } from "@/views/announcements";
import { EmptyBoard, Greeting, PassTile, RequestTile, SectionTitle, TileGrid } from "@/components/board";

const DAY = 86_400_000;

function useClass() {
  const { state } = useDemo();
  const now = useNow();
  const teacher = getTeacher(PERSONA.teacherId);
  const roster = STUDENTS.filter((s) => s.teacherId === teacher.id);
  const passes = state.passes.filter((p) => p.teacherId === teacher.id);
  const pending = passes.filter((p) => p.status === "pending").sort((a, b) => a.requestedAt - b.requestedAt);
  const active = passes.filter((p) => p.status === "active").sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  const today = passes.filter((p) => isSameDay(p.requestedAt, now)).sort((a, b) => b.requestedAt - a.requestedAt);
  const ops = passes
    .map((p) => ({ p, s: operationalStatus(p, now, state.settings) }))
    .filter((x): x is { p: Pass; s: OperationalStatus } => !!x.s && x.s !== "active");
  const coverage = state.coverage.find((c) => c.teacherId === teacher.id);
  const limit = classLimitFor(state.settings, teacher.id);
  return { state, now, teacher, roster, passes, pending, active, today, ops, coverage, limit };
}

function CoverageBanner() {
  const { coverage } = useClass();
  if (!coverage) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 px-4 py-3 text-sm">
      <UserCog className="size-5 shrink-0 text-brand-600" aria-hidden />
      <p className="min-w-0 flex-1 text-ink-2">
        <span className="font-semibold text-ink">Coverage mode.</span> You are acting as {coverage.substitute} (substitute) since {formatClock(coverage.since)}. Pending
        approvals moved to the substitute; active passes continue unchanged.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Control center (dashboard)                                          */
/* ------------------------------------------------------------------ */

export function TeacherDashboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { teacher, roster, pending, active, ops, limit, coverage } = useClass();
  const inspector = useInspector();
  const awaiting = ops.filter((o) => o.s === "awaiting-confirmation").map((o) => o.p);
  const checkIns = ops.filter((o) => o.s === "overdue" || o.s === "unresolved").length;
  const outIds = new Set(active.map((p) => p.studentId));

  return (
    <>
      <Greeting
        name={coverage ? coverage.substitute : teacher.displayName}
        line={`${teacher.subject} · ${teacher.room} · ${roster.length - outIds.size} of ${roster.length} students in class`}
        actions={
          checkIns > 0 && (
            <Button variant="danger" icon={BellRing} onClick={() => onNavigate("attention")}>
              {checkIns} {checkIns === 1 ? "pass needs" : "passes need"} a check-in
            </Button>
          )
        }
      />
      <CoverageBanner />

      {pending.length > 0 && (
        <section aria-label="Requests waiting for you">
          <SectionTitle count={pending.length}>Waiting for you</SectionTitle>
          <TileGrid wide>
            {pending.map((p) => (
              <RequestTile key={p.id} pass={p} />
            ))}
          </TileGrid>
        </section>
      )}

      <section aria-label="Students out of class">
        <SectionTitle
          action={
            <span className={cx("text-sm font-semibold", active.length >= limit ? "text-crit-ink" : "text-ink-3")}>
              {active.length} of {limit} allowed out
            </span>
          }
        >
          Out of class
        </SectionTitle>
        {active.length ? (
          <TileGrid>
            {active.map((p) => (
              <PassTile key={p.id} pass={p} />
            ))}
          </TileGrid>
        ) : (
          <EmptyBoard icon={Users} title="Everyone is in class" body="When you approve a pass, the student shows up here with a live timer." />
        )}
      </section>

      {awaiting.length > 0 && (
        <section aria-label="Returns to confirm">
          <SectionTitle count={awaiting.length}>Back from a pass</SectionTitle>
          <TileGrid wide>
            {awaiting.map((p) => (
              <RequestTile key={p.id} pass={p} />
            ))}
          </TileGrid>
        </section>
      )}

      <section aria-label="Your class">
        <SectionTitle action={<Button size="sm" variant="ghost" onClick={() => onNavigate("my-class")}>Manage class</Button>}>Your class</SectionTitle>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
          {roster.map((s) => {
            const out = outIds.has(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => inspector.open({ kind: "student", id: s.id })}
                className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line bg-white px-3 py-2 text-left hover:border-brand-300"
              >
                <Avatar first={s.firstName} last={s.lastName} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-ink">
                    {s.firstName} {s.lastName}
                  </span>
                  <span className={cx("block text-xs", out ? "font-semibold text-brand-600" : "text-ink-3")}>{out ? "Out on a pass" : "In class"}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="mt-8">
        <ActiveAnnouncements audience="staff" compact />
      </div>
    </>
  );
}

function studentLabel(p: Pass) {
  const s = STUDENTS.find((x) => x.id === p.studentId)!;
  return `${s.firstName} ${s.lastName}`;
}

/* ------------------------------------------------------------------ */
/* Class passes                                                        */
/* ------------------------------------------------------------------ */

type Tab = "requests" | "out" | "log";

export function TeacherPassesView() {
  const { now, teacher, pending, active, today, limit } = useClass();
  const [tab, setTab] = useState<Tab>("requests");

  return (
    <>
      <PageHeader title="Active Passes" eyebrow={`${teacher.displayName} · ${teacher.subject} · ${teacher.room}`} description="Every pass for your class today, from request to confirmed return." />
      <CoverageBanner />
      <div className="mb-5 overflow-x-auto">
        <Segmented<Tab>
          label="Pass list"
          value={tab}
          onChange={setTab}
          options={[
            { value: "requests", label: `Requests (${pending.length})` },
            { value: "out", label: `Out now (${active.length})` },
            { value: "log", label: `Today's log (${today.length})` },
          ]}
        />
      </div>

      {tab === "requests" && (
        <Card title="Pending requests" subtitle="Approve to start the student's pass timer immediately.">
          {pending.length ? (
            <div className="space-y-3">
              {pending.map((p) => (
                <ApprovalCard key={p.id} pass={p} />
              ))}
            </div>
          ) : (
            <EmptyState icon={Inbox} title="No pending requests" body="New requests from your students appear here instantly." />
          )}
        </Card>
      )}

      {tab === "out" && (
        <Card title="Out of class now" subtitle={`${active.length} of ${limit} allowed · live timers against each pass limit`}>
          {active.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {active.map((p) => (
                <ActivePassRow key={p.id} pass={p} actionsSlot={<PassActions pass={p} />} />
              ))}
            </div>
          ) : (
            <EmptyState icon={Users} title="Everyone is in class" body="Approved passes appear here with a live timer." />
          )}
        </Card>
      )}

      {tab === "log" && (
        <Card title="Today's log" subtitle={`All requests from your class on ${new Date(now).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" })}`}>
          {today.length ? <PassHistoryTable passes={today} showStudent detailed /> : <EmptyState icon={Inbox} title="No passes yet today" />}
        </Card>
      )}

      <p className="mt-4 text-xs text-ink-3">Times use the simulated school clock ({formatClock(now)}).</p>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Attention queue                                                     */
/* ------------------------------------------------------------------ */

const GROUPS: OperationalStatus[] = ["unresolved", "overdue", "approaching", "awaiting-confirmation", "on-hold"];
const GROUP_HELP: Record<OperationalStatus, string> = {
  unresolved: "Well past the time limit and escalated to administrators. Check in and resolve.",
  overdue: "Past the time limit. A quick check-in is usually enough.",
  approaching: "Close to the time limit. No action needed yet.",
  "awaiting-confirmation": "The student reported they are back. Confirm when you see them.",
  "on-hold": "Follow-up alerts paused by staff with a known reason.",
  active: "",
};

export function AttentionView() {
  const { state, actions } = useDemo();
  const { now, ops } = useClass();
  const confirm = useConfirm();
  const toast = useToast();
  const e = state.settings.escalation;
  const sample = thresholds(15, e);
  const alertFor = (p: Pass) => state.alerts.find((a) => (a.key === `pass:${p.id}` || a.key === `return:${p.id}`) && a.status !== "resolved");

  return (
    <>
      <PageHeader
        title="Attention Queue"
        description="Passes that are approaching their limit, overdue, unresolved or waiting for you to confirm a return."
      />
      <CoverageBanner />
      <div className="mb-6 rounded-2xl border border-line bg-white p-4 text-[13px] text-ink-2">
        <p>
          <span className="font-semibold text-ink">Neutral by design.</span> Elapsed pass time does not establish a student&apos;s physical location or prove misconduct.
          RealPass never creates disciplinary actions or accusations. Statuses here are prompts to check in.
        </p>
        <p className="mt-2 text-ink-3">
          Current thresholds for a 15-minute pass: reminder at {sample.reminder} min, overdue after {sample.overdue} min, unresolved at {sample.unresolved} min. Returns
          wait {e.returnConfirmMin} min for confirmation before they are flagged.
        </p>
      </div>

      {ops.length === 0 && (
        <Card>
          <EmptyState icon={CircleCheck} title="Nothing needs attention" body="Approaching, overdue and unconfirmed passes appear here automatically." />
        </Card>
      )}

      <div className="space-y-6">
        {GROUPS.map((g) => {
          const items = ops.filter((o) => o.s === g);
          if (!items.length) return null;
          const meta = OPS_META[g];
          return (
            <Card key={g} title={`${OPERATIONAL_LABEL[g]} (${items.length})`} subtitle={GROUP_HELP[g]} icon={meta.icon}>
              <ul className="space-y-3">
                {items.map(({ p }) => {
                  const alert = alertFor(p);
                  const d = getDestination(p.destinationId);
                  const limit = passLimitMin(p, state.settings);
                  return (
                    <li key={p.id} className={cx("rounded-xl border p-3.5", g === "unresolved" ? "border-crit/40" : g === "overdue" ? "border-warn/60" : "border-line")}>
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-ink">{studentLabel(p)}</span>
                            <OpsStatusBadge pass={p} />
                            {alert && <Badge tone="muted">{alert.status === "acknowledged" ? `Acknowledged${alert.assignee ? ` · ${alert.assignee}` : ""}` : "Not yet acknowledged"}</Badge>}
                          </div>
                          <div className="mt-1 text-[13px] text-ink-2">
                            {d.name} ·{" "}
                            {p.status === "active" ? (
                              <>
                                <PassTimer pass={p} /> · started {formatClock(p.startedAt!)}
                              </>
                            ) : (
                              <>reported back {formatRelative(p.endedAt!, now)} · out {formatMinutes(elapsedMs(p, now) / 60_000)}</>
                            )}
                          </div>
                          {p.escalation?.hold && <p className="mt-1 text-[13px] text-ink-3">Paused by {p.escalation.hold.by}: {p.escalation.hold.reason}</p>}
                          {p.status === "active" && <ElapsedBar pass={p} className="mt-2 max-w-md" />}
                          {p.status === "active" && <p className="mt-1 text-xs text-ink-3">{limit}-minute limit · {p.policySource ?? "school default"}</p>}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                        {alert && alert.status === "open" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              actions.alertAction(alert.id, "acknowledge");
                              toast("Acknowledged");
                            }}
                          >
                            Acknowledge
                          </Button>
                        )}
                        {alert && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const r = await confirm({
                                title: "Resolve this alert?",
                                body: "Record what you found. The pass itself keeps running unless you end it.",
                                confirmLabel: "Resolve",
                                tone: "success",
                                reason: { label: "Resolution note", required: true, suggestions: ["Checked in with the student", "Student was with the nurse", "Student is back in class"] },
                              });
                              if (r.ok) {
                                actions.alertAction(alert.id, "resolve", { note: r.reason });
                                toast("Alert resolved");
                              }
                            }}
                          >
                            Resolve…
                          </Button>
                        )}
                        <PassActions pass={p} showDetails />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* My class: class management and coverage                             */
/* ------------------------------------------------------------------ */

type HistRange = "today" | "5d" | "all";

export function MyClassView() {
  const { state, actions } = useDemo();
  const { now, teacher, roster, passes, today, coverage, limit } = useClass();
  const caps = useCapabilities();
  const confirm = useConfirm();
  const toast = useToast();
  const inspector = useInspector();
  const [sub, setSub] = useState(SUBSTITUTES[0]);
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState<string | null | undefined>(undefined);
  const [range, setRange] = useState<HistRange>("today");
  const classExceptions = state.exceptions.filter((e) => roster.some((s) => s.id === e.studentId));
  const history = passes
    .filter((p) => (range === "today" ? isSameDay(p.requestedAt, now) : range === "5d" ? p.requestedAt >= now - 7 * DAY : true))
    .sort((a, b) => b.requestedAt - a.requestedAt);
  const schoolDefault = state.settings.classPassLimit;

  const setLimit = (v: number) => {
    const prev = limit;
    actions.updateSettings(
      { classLimits: { ...state.settings.classLimits, [teacher.id]: v } },
      { action: "policy.changed", target: `${teacher.room} class limit`, prev: `${prev} at once`, next: `${v} at once`, reason: "Set by teacher" },
    );
  };

  return (
    <>
      <PageHeader title="My Class" eyebrow={`${teacher.subject} · ${teacher.room}`} description="Class limit, students, temporary exceptions, coverage and history." />
      <CoverageBanner />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-6">
          <Card title="Students" subtitle="Open a student to see which rule controls their passes" action={caps.manageExceptions && <Button size="sm" variant="secondary" icon={Plus} onClick={() => setAdding(null)}>Temporary exception</Button>}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs text-ink-3">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Student</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Today</th>
                    <th className="py-2 pr-3 font-semibold">Exceptions</th>
                    <th className="py-2 font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {roster.map((s) => {
                    const p = passes.filter((x) => x.studentId === s.id && (x.status === "active" || x.status === "pending")).sort((a, b) => b.requestedAt - a.requestedAt)[0];
                    const exc = activeExceptions(state, s.id, now);
                    return (
                      <tr key={s.id} className="border-t border-line">
                        <td className="py-2.5 pr-3">
                          <button type="button" className="flex items-center gap-2 font-medium text-ink hover:underline" onClick={() => inspector.open({ kind: "student", id: s.id })}>
                            <Avatar first={s.firstName} last={s.lastName} size="sm" />
                            {s.firstName} {s.lastName}
                          </button>
                        </td>
                        <td className="py-2.5 pr-3">{p ? <PassStatusBadge status={displayStatus(p, now, state.settings)} /> : <Badge tone="muted">In class</Badge>}</td>
                        <td className="tabular py-2.5 pr-3 text-ink-2">{today.filter((x) => x.studentId === s.id && x.startedAt).length}</td>
                        <td className="py-2.5 pr-3 text-[13px] text-ink-2">{exc.length ? exc.map(exceptionSummary).join(", ") : "—"}</td>
                        <td className="py-2.5 text-right">
                          {caps.manageExceptions && (
                            <Button size="sm" variant="ghost" onClick={() => setAdding(s.id)}>
                              Exception
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card
            title="Class history"
            subtitle={caps.viewHistory ? `${history.length} requests` : undefined}
            action={
              caps.viewHistory && (
                <Segmented<HistRange>
                  size="sm"
                  label="History range"
                  value={range}
                  onChange={setRange}
                  options={[
                    { value: "today", label: "Today" },
                    { value: "5d", label: "Last 7 days" },
                    { value: "all", label: "All" },
                  ]}
                />
              )
            }
          >
            {!caps.viewHistory ? (
              <EmptyState icon={ShieldQuestionMark} title="History is hidden during coverage" body="An administrator can allow substitutes to view history in Settings → Permissions." />
            ) : history.length ? (
              <PassHistoryTable passes={history} showStudent detailed />
            ) : (
              <EmptyState icon={Inbox} title="No passes in this range" />
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card title="Class limit" subtitle="Students from this class out at the same time">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <NumberStepper label="Class limit" value={limit} min={1} max={6} onChange={setLimit} suffix="at once" disabled={!caps.setClassLimit} />
              {state.settings.classLimits[teacher.id] !== undefined && state.settings.classLimits[teacher.id] !== schoolDefault && caps.setClassLimit && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const rest = { ...state.settings.classLimits };
                    delete rest[teacher.id];
                    actions.updateSettings({ classLimits: rest }, { action: "policy.changed", target: `${teacher.room} class limit`, prev: `${limit} at once`, next: `School default (${schoolDefault})`, reason: "Reset by teacher" });
                  }}
                >
                  Use school default ({schoolDefault})
                </Button>
              )}
            </div>
            {!caps.setClassLimit && <p className="mt-2 text-xs text-ink-3">Changing the class limit is not allowed for this role (Settings → Permissions).</p>}
            <p className="mt-3 text-xs text-ink-3">Period rules can tighten this during specific periods. Urgent requests and accommodations are never blocked by it.</p>
          </Card>

          <Card title="Coverage mode" icon={UserCog} subtitle="Hand supervision to a substitute without interrupting passes">
            {coverage ? (
              <>
                <p className="text-sm text-ink-2">
                  <span className="font-semibold text-ink">{coverage.substitute}</span> has supervised {teacher.room} since {formatClock(coverage.since)}, assigned by {coverage.assignedBy}.
                </p>
                <p className="mt-1 text-[13px] text-ink-3">Reason: {coverage.reason}</p>
                <Button
                  className="mt-4"
                  variant="secondary"
                  onClick={async () => {
                    const r = await confirm({ title: `Return supervision to ${teacher.displayName}?`, body: "Pending requests return to the regular teacher. Active passes continue.", confirmLabel: "End coverage" });
                    if (r.ok) {
                      actions.endCoverage(teacher.id);
                      toast("Coverage ended");
                    }
                  }}
                >
                  End coverage
                </Button>
              </>
            ) : (
              <>
                <div className="space-y-3">
                  <Field label="Substitute">
                    <Select value={sub} onChange={(e) => setSub(e.target.value)}>
                      {SUBSTITUTES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Reason">
                    <TextInput value={reason} onChange={(e) => setReason(e.target.value.slice(0, 120))} placeholder="e.g. Department meeting, 3rd period" />
                  </Field>
                </div>
                <ul className="mt-3 space-y-1 text-[13px] text-ink-2">
                  <li>• Pending approvals transfer to the substitute</li>
                  <li>• Active passes keep running unchanged</li>
                  <li>• The change is recorded in the change history</li>
                </ul>
                <Button
                  className="mt-4"
                  icon={UserCog}
                  disabled={!reason.trim()}
                  onClick={async () => {
                    const r = await confirm({ title: `Assign ${sub} to ${teacher.room}?`, body: "You will act as the substitute in the Teacher role until coverage ends.", confirmLabel: "Start coverage" });
                    if (r.ok) {
                      actions.setCoverage(teacher.id, sub, reason.trim());
                      setReason("");
                      toast(`${sub} is now covering ${teacher.room}`);
                    }
                  }}
                >
                  Start coverage
                </Button>
              </>
            )}
          </Card>

          <Card title="Exceptions in this class" subtitle="Accommodations are managed by administrators">
            {classExceptions.length ? (
              <ul className="space-y-2 text-sm">
                {classExceptions.map((e) => {
                  const s = roster.find((x) => x.id === e.studentId)!;
                  const live = activeExceptions(state, e.studentId, now).some((x) => x.id === e.id);
                  return (
                    <li key={e.id} className="flex items-start justify-between gap-2 rounded-xl border border-line p-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-ink">
                          {s.firstName} {s.lastName}
                        </div>
                        <div className="text-[13px] text-ink-2">{exceptionSummary(e)}</div>
                        <div className="text-xs text-ink-3">{EXCEPTION_META[e.kind].supportive ? "Supportive" : "Limit"} · by {e.authorizedBy}</div>
                      </div>
                      <Badge tone={live ? "good" : "muted"}>{live ? "Active" : e.revokedAt ? "Revoked" : "Inactive"}</Badge>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">None.</p>
            )}
          </Card>
        </div>
      </div>
      {adding !== undefined && <ExceptionForm studentId={adding ?? undefined} onClose={() => setAdding(undefined)} />}
    </>
  );
}
