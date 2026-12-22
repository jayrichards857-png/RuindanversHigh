"use client";

import { ArrowRight, FlaskConical, GitBranch, Layers, Pencil, Plus, Save, Scale, UserCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { ChangeList } from "@/components/change-list";
import { GroupHeading, PlaceOptions } from "@/components/destination";
import { ExceptionForm } from "@/components/exception-form";
import { InheritanceStack, useInspector } from "@/components/inspector";
import { Field, Select, Tabs, useConfirm, useToast } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, FloorDot, NumberStepper, PageHeader, Segmented, cx } from "@/components/ui";
import { usePassReport } from "@/components/pass-report";
import { historyBefore, type ReportDay } from "@/lib/analytics";
import { formatShortDay } from "@/lib/format";
import { EXCEPTION_META, exceptionState, exceptionSummary, resolvePolicy, thresholds } from "@/lib/policy";
import { describeSettingsChange } from "@/lib/settings-history";
import { PERIOD_CATEGORY_LABEL, activeSchedule, formatMinuteOfDay } from "@/lib/schedule";
import { currentStudents, getDestination, getStudent, placeGroups, studentName } from "@/lib/school";
import { currentProposal, simulate, type Proposal, type SimResult } from "@/lib/simulator";
import type { BellPeriod, GradeKey, GradeRule, PeriodCategory, PeriodRule, Settings } from "@/lib/types";
import { takeSection } from "@/state/prefill";
import { useDemo, useNow, useSession } from "@/state/demo";
import { EditDestination } from "@/views/building";

type Tab = "school" | "periods" | "grades" | "individual" | "inheritance" | "simulator";

export function PoliciesView() {
  const { state } = useDemo();
  const now = useNow();
  const [tab, setTab] = useState<Tab>(() => takeSection<Tab>("policies", "school"));
  const activeOverrides = state.exceptions.filter((e) => exceptionState(e, now) === "active").length;
  return (
    <>
      <PageHeader
        title="Policies"
        description="The detailed rules behind every pass. Start with School-wide; most schools rarely need the rest. When rules overlap, the most specific one wins: school, then period, then grade, then a student exception. Urgent access and approved accommodations are never blocked by ordinary limits."
      />
      <Tabs<Tab>
        label="Policy sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "school", label: "School-wide", icon: Scale },
          { value: "periods", label: "Periods" },
          { value: "grades", label: "Grades" },
          { value: "individual", label: "Student exceptions", count: activeOverrides },
          { value: "inheritance", label: "Which rule applies?", icon: GitBranch },
          { value: "simulator", label: "Preview changes", icon: FlaskConical },
        ]}
      />
      {tab === "school" && <SchoolRules />}
      {tab === "periods" && <PeriodRules />}
      {tab === "grades" && <GradeRules />}
      {tab === "individual" && <Overrides />}
      {tab === "inheritance" && <Inheritance />}
      {tab === "simulator" && <Simulator />}
    </>
  );
}

/** Save bar used by every draft-based editor. */
function SaveBar({ dirty, onSave, onReset, label = "Save changes" }: { dirty: boolean; onSave: () => void; onReset: () => void; label?: string }) {
  return (
    <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
      {dirty && <span className="mr-auto text-[13px] text-warn-ink">Unsaved changes</span>}
      <Button variant="ghost" disabled={!dirty} onClick={onReset}>
        Discard
      </Button>
      <Button icon={Save} disabled={!dirty} onClick={onSave}>
        {label}
      </Button>
    </div>
  );
}

function useAuditedSave() {
  const { state, actions } = useDemo();
  const confirm = useConfirm();
  const toast = useToast();
  return async (title: string, patch: Partial<Settings>, saved: string) => {
    const r = await confirm({
      title,
      body: (
        <>
          <ChangeList entries={describeSettingsChange(state.settings, { ...state.settings, ...patch })} />
          <p className="mt-2">Applies immediately to every role and is recorded in the change history.</p>
        </>
      ),
      confirmLabel: "Publish change",
      reason: { label: "Reason for the change", required: true, suggestions: ["Admin team decision", "Pilot for two weeks", "Feedback from teachers"] },
    });
    if (!r.ok) return false;
    actions.updateSettings(patch, r.reason);
    toast(`${saved} updated`);
    return true;
  };
}

/* ------------------------------ School-wide ----------------------------- */

function SchoolRules() {
  const { state } = useDemo();
  const s = state.settings;
  const save = useAuditedSave();
  const base = { expiry: s.pendingExpiryMinutes, school: s.maxSchoolwidePasses, classLimit: s.classPassLimit, ...s.escalation };
  const [d, setD] = useState(base);
  const [editing, setEditing] = useState<string | null>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const t = thresholds(15, d);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card title="Pass rules" subtitle="Defaults for every request">
        <div className="divide-y divide-line">
          <RuleRow label="Request expiration" help="Pending requests expire if no one answers.">
            <NumberStepper label="Request expiration" value={d.expiry} min={1} max={15} suffix="min" onChange={(v) => setD({ ...d, expiry: v })} />
          </RuleRow>
          <RuleRow label="Maximum simultaneous passes (school)" help="Across the whole building.">
            <NumberStepper label="Maximum school-wide passes" value={d.school} min={5} max={80} suffix="passes" onChange={(v) => setD({ ...d, school: v })} />
          </RuleRow>
          <RuleRow label="Default class limit" help="Students from one class out at once. Teachers may adjust if permitted.">
            <NumberStepper label="Default class limit" value={d.classLimit} min={1} max={6} suffix="at once" onChange={(v) => setD({ ...d, classLimit: v })} />
          </RuleRow>
        </div>
        <h3 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-ink-3">Follow-up alert timing</h3>
        <div className="divide-y divide-line">
          <RuleRow label="Reminder" help="Minutes before the time limit.">
            <NumberStepper label="Reminder before limit" value={d.reminderBeforeMin} min={0} max={10} suffix="min" onChange={(v) => setD({ ...d, reminderBeforeMin: v })} />
          </RuleRow>
          <RuleRow label="Overdue grace" help="Minutes after the limit before a pass counts as overdue.">
            <NumberStepper label="Overdue grace" value={d.overdueGraceMin} min={0} max={10} suffix="min" onChange={(v) => setD({ ...d, overdueGraceMin: v })} />
          </RuleRow>
          <RuleRow label="Alert administrators after" help="Minutes after the limit before administrators are alerted.">
            <NumberStepper label="Unresolved after" value={d.unresolvedAfterMin} min={2} max={30} suffix="min" onChange={(v) => setD({ ...d, unresolvedAfterMin: v })} />
          </RuleRow>
          <RuleRow label="Return confirmation" help="Minutes a self-reported return may wait before it is flagged.">
            <NumberStepper label="Return confirmation" value={d.returnConfirmMin} min={1} max={20} suffix="min" onChange={(v) => setD({ ...d, returnConfirmMin: v })} />
          </RuleRow>
        </div>
        <p className="mt-3 rounded-xl bg-canvas px-3 py-2 text-[13px] text-ink-2">
          For a 15-minute pass: reminder at {t.reminder} min, overdue after {t.overdue} min, unresolved at {t.unresolved} min. Teachers are notified when a pass is overdue;
          administrators when it is unresolved. Nothing here creates a disciplinary record.
        </p>
        <SaveBar
          dirty={dirty}
          onReset={() => setD(base)}
          onSave={async () => {
            const ok = await save(
              "Publish school-wide rules?",
              { pendingExpiryMinutes: d.expiry, maxSchoolwidePasses: d.school, classPassLimit: d.classLimit, escalation: { reminderBeforeMin: d.reminderBeforeMin, overdueGraceMin: d.overdueGraceMin, unresolvedAfterMin: d.unresolvedAfterMin, returnConfirmMin: d.returnConfirmMin } },
              "School-wide pass rules",
            );
            if (!ok) setD(d);
          }}
        />
      </Card>

      <Card title="Destination defaults" subtitle="Time limits, simultaneous passes and approval per destination">
        <div className="space-y-5">
          {placeGroups().map((g) => (
            <section key={g.key} aria-label={g.label}>
              <GroupHeading>{g.label}</GroupHeading>
              <ul className="divide-y divide-line border-t border-line">
                {g.places.map((dest) => {
                  const p = s.policies[dest.id];
                  return (
                    <li key={dest.id} className="flex flex-wrap items-center gap-3 py-2.5">
                      <FloorDot floor={dest.floor} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-ink">{dest.name}</div>
                        <div className="text-xs text-ink-3">
                          {p.timeLimitMin} min · up to {p.maxConcurrent} at once · {p.approval === "auto" ? "automatic approval" : "teacher approval"}
                          {!p.enabled && " · not offered"}
                        </div>
                      </div>
                      <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(dest.id)}>
                        Edit
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <p className="mt-3 text-xs text-ink-3">Closures and temporary unavailability are managed in Building.</p>
      </Card>
      {editing && <EditDestination id={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RuleRow({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-ink">{label}</div>
        {help && <div className="text-[13px] text-ink-3">{help}</div>}
      </div>
      {children}
    </div>
  );
}

/* -------------------------------- Periods ------------------------------- */

const CATS: PeriodCategory[] = ["first", "morning", "lunch", "afternoon", "passing", "dismissal"];

function periodsInCategory(cat: PeriodCategory, dismissal: number): string {
  const periods = activeSchedule().periods;
  const classes = periods.filter((p) => p.kind === "class");
  const lunch = periods.find((p) => p.kind === "lunch");
  const last = periods[periods.length - 1];
  if (cat === "first") return classes[0] ? `${classes[0].short} ${formatMinuteOfDay(classes[0].start)}–${formatMinuteOfDay(classes[0].end)}` : "—";
  if (cat === "lunch") return lunch ? `${formatMinuteOfDay(lunch.start)}–${formatMinuteOfDay(lunch.end)}` : "No lunch period";
  if (cat === "passing") return "Between periods";
  if (cat === "dismissal") return last ? `Last ${dismissal} min (from ${formatMinuteOfDay(last.end - dismissal)})` : "—";
  const list = classes.slice(1).filter((p) => (lunch ? (cat === "morning" ? p.start < lunch.start : p.start >= lunch.end) : cat === "morning"));
  return list.length ? list.map((p) => p.short).join(", ") : "—";
}

function PeriodRules() {
  const { state } = useDemo();
  const save = useAuditedSave();
  const base = state.settings.periodRules;
  const [d, setD] = useState<Record<PeriodCategory, PeriodRule>>(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const set = (c: PeriodCategory, patch: Partial<PeriodRule>) => setD({ ...d, [c]: { ...d[c], ...patch } });

  return (
    <Card title={`Period rules · ${activeSchedule().name}`} subtitle="Rules follow the bell schedule. Change the schedule in Settings → General.">
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-xs text-ink-3">
            <tr>
              <th className="py-2 pr-3 font-semibold">Period</th>
              <th className="py-2 pr-3 font-semibold">Approval mode</th>
              <th className="py-2 pr-3 font-semibold">No passes in first</th>
              <th className="py-2 pr-3 font-semibold">No passes in last</th>
              <th className="py-2 font-semibold">Class limit</th>
            </tr>
          </thead>
          <tbody>
            {CATS.map((c) => (
              <tr key={c} className="border-t border-line">
                <td className="py-3 pr-3">
                  <div className="font-semibold text-ink">{PERIOD_CATEGORY_LABEL[c]}</div>
                  <div className="text-xs text-ink-3">{periodsInCategory(c, state.settings.schedule.dismissalWindowMin)}</div>
                </td>
                <td className="py-3 pr-3">
                  <Select value={d[c].mode} onChange={(e) => set(c, { mode: e.target.value as PeriodRule["mode"] })} aria-label={`${PERIOD_CATEGORY_LABEL[c]} approval mode`} className="w-48">
                    <option value="standard">Standard (destination rule)</option>
                    <option value="auto-approve">Approve automatically</option>
                    <option value="urgent-only">Urgent requests only</option>
                  </Select>
                </td>
                <td className="py-3 pr-3">
                  <NumberStepper label={`${PERIOD_CATEGORY_LABEL[c]} no passes in first minutes`} value={d[c].noPassFirstMin} min={0} max={20} suffix="min" onChange={(v) => set(c, { noPassFirstMin: v })} />
                </td>
                <td className="py-3 pr-3">
                  <NumberStepper label={`${PERIOD_CATEGORY_LABEL[c]} no passes in last minutes`} value={d[c].noPassLastMin} min={0} max={20} suffix="min" onChange={(v) => set(c, { noPassLastMin: v })} />
                </td>
                <td className="py-3">
                  <Select
                    value={d[c].classLimit == null ? "" : String(d[c].classLimit)}
                    onChange={(e) => set(c, { classLimit: e.target.value === "" ? null : Number(e.target.value) })}
                    aria-label={`${PERIOD_CATEGORY_LABEL[c]} class limit`}
                    className="w-40"
                  >
                    <option value="">Inherit ({state.settings.classPassLimit})</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} at once
                      </option>
                    ))}
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-3">“No passes” windows and “urgent only” apply to routine requests. Urgent requests and approved accommodations always go through.</p>
      <SaveBar dirty={dirty} onReset={() => setD(base)} onSave={() => save("Publish period rules?", { periodRules: d }, "Period rules")} />
    </Card>
  );
}

/* -------------------------------- Grades -------------------------------- */

const GRADES: GradeKey[] = ["9", "10", "11", "12"];

function GradeRules() {
  const { state } = useDemo();
  const save = useAuditedSave();
  const base = state.settings.gradeRules;
  const [d, setD] = useState<Record<GradeKey, GradeRule>>(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const set = (g: GradeKey, patch: Partial<GradeRule>) => setD({ ...d, [g]: { ...d[g], ...patch } });
  return (
    <Card title="Grade-level rules" subtitle="Override school defaults for a whole grade">
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-ink-3">
            <tr>
              <th className="py-2 pr-3 font-semibold">Grade</th>
              <th className="py-2 pr-3 font-semibold">Routine passes per day</th>
              <th className="py-2 pr-3 font-semibold">Time adjustment</th>
              <th className="py-2 pr-3 font-semibold">Approval</th>
              <th className="py-2 font-semibold">Students</th>
            </tr>
          </thead>
          <tbody>
            {GRADES.map((g) => (
              <tr key={g} className="border-t border-line">
                <td className="py-3 pr-3 font-semibold text-ink">Grade {g}</td>
                <td className="py-3 pr-3">
                  <Select value={d[g].dailyLimit == null ? "" : String(d[g].dailyLimit)} onChange={(e) => set(g, { dailyLimit: e.target.value === "" ? null : Number(e.target.value) })} aria-label={`Grade ${g} daily limit`} className="w-40">
                    <option value="">No limit</option>
                    {[2, 3, 4, 5, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} per day
                      </option>
                    ))}
                  </Select>
                </td>
                <td className="py-3 pr-3">
                  <NumberStepper label={`Grade ${g} time adjustment`} value={d[g].extraMinutes} min={-3} max={10} suffix="min" onChange={(v) => set(g, { extraMinutes: v })} />
                </td>
                <td className="py-3 pr-3">
                  <Select value={d[g].approval} onChange={(e) => set(g, { approval: e.target.value as GradeRule["approval"] })} aria-label={`Grade ${g} approval`} className="w-44">
                    <option value="inherit">Inherit</option>
                    <option value="auto">Approve automatically</option>
                  </Select>
                </td>
                <td className="tabular py-3 text-ink-2">{currentStudents().filter((s) => String(s.grade) === g).length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SaveBar dirty={dirty} onReset={() => setD(base)} onSave={() => save("Publish grade rules?", { gradeRules: d }, "Grade-level rules")} />
    </Card>
  );
}

/* ------------------------------ Individual ------------------------------ */

type ExFilter = "active" | "scheduled" | "ended" | "all";

function Overrides() {
  const { state, actions } = useDemo();
  const now = useNow();
  const confirm = useConfirm();
  const toast = useToast();
  const inspector = useInspector();
  const [filter, setFilter] = useState<ExFilter>("active");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const list = state.exceptions.filter((e) => {
    const st = exceptionState(e, now);
    return filter === "all" || (filter === "ended" ? st === "expired" || st === "revoked" : st === filter);
  });
  const dueReview = state.exceptions.filter((e) => exceptionState(e, now) === "active" && e.reviewAt && e.reviewAt <= now + 7 * 86_400_000).length;

  return (
    <Card
      title="Student exceptions"
      subtitle={dueReview ? `${dueReview} due for review within 7 days` : "Effective, expiry and review dates with full history"}
      action={
        <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
          New override
        </Button>
      }
    >
      <div className="mb-4">
        <Segmented<ExFilter>
          size="sm"
          label="Override status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "active", label: "Active" },
            { value: "scheduled", label: "Scheduled" },
            { value: "ended", label: "Expired or revoked" },
            { value: "all", label: "All" },
          ]}
        />
      </div>
      {list.length ? (
        <ul className="space-y-3">
          {list.map((e) => {
            const st = exceptionState(e, now);
            const s = getStudent(e.studentId);
            return (
              <li key={e.id} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button type="button" className="font-semibold text-ink hover:underline" onClick={() => inspector.open({ kind: "student", id: e.studentId })}>
                      {s.firstName} {s.lastName}
                    </button>
                    <span className="ml-2 text-xs text-ink-3">Grade {s.grade}</span>
                    <div className="text-sm text-ink">{exceptionSummary(e)}</div>
                    <p className="text-[13px] text-ink-2">{e.reason}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={EXCEPTION_META[e.kind].supportive ? "brand" : "neutral"}>{EXCEPTION_META[e.kind].supportive ? "Supportive" : "Limit"}</Badge>
                    <Badge tone={st === "active" ? "good" : st === "scheduled" ? "brand" : "muted"}>{st[0].toUpperCase() + st.slice(1)}</Badge>
                  </div>
                </div>
                <p className="mt-2 text-xs text-ink-3">
                  Authorized by {e.authorizedBy} · effective {formatShortDay(e.effectiveFrom)} · {e.expiresAt ? `expires ${formatShortDay(e.expiresAt)}` : "no expiry"}
                  {e.reviewAt ? ` · review ${formatShortDay(e.reviewAt)}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                    {open === e.id ? "Hide history" : `History (${e.history.length})`}
                  </Button>
                  {(st === "active" || st === "scheduled") && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={UserCheck}
                        onClick={async () => {
                          const r = await confirm({ title: "Record a review", body: "Confirms the override is still appropriate and sets the next review 30 days out.", confirmLabel: "Record review", reason: { label: "Review note", required: true, suggestions: ["Still needed", "Discussed with family", "Plan unchanged"] } });
                          if (r.ok) {
                            actions.reviewException(e.id, r.reason, now + 30 * 86_400_000);
                            toast("Review recorded");
                          }
                        }}
                      >
                        Review
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          const r = await confirm({ title: "Revoke this override?", confirmLabel: "Revoke", tone: "danger", reason: { label: "Reason", required: true, suggestions: ["No longer needed", "Entered in error", "Replaced by a new plan"] } });
                          if (r.ok) {
                            actions.revokeException(e.id, r.reason);
                            toast("Override revoked");
                          }
                        }}
                      >
                        Revoke
                      </Button>
                    </>
                  )}
                </div>
                {open === e.id && (
                  <ol className="mt-3 space-y-1.5 border-l border-line pl-4 text-[13px]">
                    {e.history.map((h, i) => (
                      <li key={i}>
                        <span className="font-semibold text-ink">{h.action}</span> · {h.by} · {formatShortDay(h.at)}
                        {h.note && <span className="text-ink-2"> — {h.note}</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon={Layers} title="No overrides in this view" />
      )}
      {adding && <ExceptionForm onClose={() => setAdding(false)} />}
    </Card>
  );
}

/* ------------------------------ Inheritance ----------------------------- */

function Inheritance() {
  const { state } = useDemo();
  const now = useNow();
  const [studentId, setStudentId] = useState("s-amara");
  const [destId, setDestId] = useState("b2-girls");
  const policy = resolvePolicy(state, studentId, destId, now);
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card title="Which rule applies?" subtitle="School default, then period, then grade, then a student exception. The most specific rule that changes something controls the pass.">
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Field label="Student">
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              {currentStudents().map((s) => (
                <option key={s.id} value={s.id}>
                  {s.firstName} {s.lastName} · Grade {s.grade}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Destination">
            <Select value={destId} onChange={(e) => setDestId(e.target.value)}>
              <PlaceOptions />
            </Select>
          </Field>
        </div>
        <InheritanceStack policy={policy} />
      </Card>
      <Card title="Result right now" subtitle={`${policy.period.label} · ${studentName(studentId)}`}>
        <dl className="space-y-2 text-sm">
          <Row label="Time limit">{policy.timeLimitMin} min</Row>
          <Row label="Approval">{policy.accommodation ? "Starts immediately" : policy.approval === "auto" ? "Automatic" : "Teacher"}</Row>
          <Row label="Class limit">{policy.limitExempt ? "Exempt" : `${policy.classLimit} at once`}</Row>
          <Row label="Daily limit">{policy.dailyLimit == null ? "None" : `${policy.routinePassesToday} of ${policy.dailyLimit} used`}</Row>
          <Row label="Controlled by">{policy.controlling.title}</Row>
        </dl>
        {policy.requestBlocks.length + policy.approvalBlocks.length > 0 ? (
          <ul className="mt-4 space-y-1 rounded-xl bg-warn-bg/60 px-3 py-2 text-[13px] text-ink">
            {[...policy.requestBlocks, ...policy.approvalBlocks].map((b) => (
              <li key={b.code}>• {b.message}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-xl bg-good-bg/60 px-3 py-2 text-[13px] text-ink">A routine request could be approved right now.</p>
        )}
        <p className="mt-3 text-xs text-ink-3">Try Amara Nwosu (accommodation), Hazel (extended time) or Jackson (daily limit).</p>
      </Card>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-3">{label}</dt>
      <dd className="text-right font-semibold text-ink">{children}</dd>
    </div>
  );
}

/* ------------------------------- Simulator ------------------------------ */

const NEEDED_DAYS = 5;

/** Demo schools try changes against made-up history; real schools against their own passes. */
function Simulator() {
  const demo = useSession().demo;
  const now = useNow();
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
  const made = useMemo(() => (demo ? historyBefore(new Date(midnight), 20) : null), [demo, midnight]);
  const real = usePassReport(demo ? 0 : 20);
  const days = made ?? real.report?.days;
  if (!days) return real.error ? <EmptyState icon={FlaskConical} title="The preview could not be loaded" body={real.error} /> : <p role="status" className="py-10 text-center text-sm text-ink-3">Counting passes…</p>;
  if (days.length < NEEDED_DAYS)
    return <EmptyState icon={FlaskConical} title="Not enough school days yet" body={`This preview compares rules using your school's own passes. It needs ${NEEDED_DAYS} finished school days with passes and has ${days.length}. You can still change every rule in the other tabs.`} />;
  return <SimulatorBody history={days} periods={real.report?.blocks} demo={demo} />;
}

function SimulatorBody({ history, periods, demo }: { history: ReportDay[]; periods?: BellPeriod[]; demo: boolean }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const confirm = useConfirm();
  const toast = useToast();
  const current = currentProposal(state.settings);
  const [p, setP] = useState<Proposal>(current);
  // Re-run when the shared state changes meaningfully (not every clock tick).
  const minute = Math.floor(now / 60_000);
  const cur = useMemo(() => simulate(state, history, current, minute * 60_000, periods), [state.passes, state.settings, history, minute]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = useMemo(() => simulate(state, history, p, minute * 60_000, periods), [state.passes, state.settings, history, p, minute]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = JSON.stringify(p) !== JSON.stringify(current);
  const bathPolicies = Object.entries(state.settings.policies).filter(([id]) => getDestination(id).kind === "bathroom");
  const uniform = bathPolicies.every(([, x]) => x.maxConcurrent === current.bathMax && x.timeLimitMin === current.bathLimit && x.approval === current.bathApproval);

  const publish = async () => {
    const r = await confirm({
      title: "Publish the proposed policy?",
      body: (
        <ul className="list-disc space-y-1 pl-5">
          {p.bathMax !== current.bathMax && <li>Bathroom simultaneous passes: {current.bathMax} → {p.bathMax}</li>}
          {p.bathLimit !== current.bathLimit && <li>Bathroom time limit: {current.bathLimit} → {p.bathLimit} min</li>}
          {p.bathApproval !== current.bathApproval && <li>Bathroom approval: {current.bathApproval} → {p.bathApproval}</li>}
          {p.classLimit !== current.classLimit && <li>Default class limit: {current.classLimit} → {p.classLimit}</li>}
        </ul>
      ),
      confirmLabel: "Publish",
      reason: { label: "Reason", required: true, suggestions: ["Checked in Preview changes", "Pilot for two weeks"] },
    });
    if (!r.ok) return;
    for (const [id] of bathPolicies) actions.updatePolicy(id, { maxConcurrent: p.bathMax, timeLimitMin: p.bathLimit, approval: p.bathApproval }, `${r.reason} (Preview changes)`);
    if (p.classLimit !== current.classLimit) actions.updateSettings({ classPassLimit: p.classLimit }, `${r.reason} (Preview changes)`);
    toast("Policy published to every role");
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 px-4 py-3 text-sm">
        <FlaskConical className="size-5 shrink-0 text-brand-600" aria-hidden />
        <p className="min-w-0 flex-1 text-ink-2">
          <span className="font-semibold text-ink">SIMULATION — estimates only.</span> Results use {demo ? "the last 20 school days of fictional demo history" : `your school's passes from the last ${history.length} school days`} and a standard queueing model. Nothing changes until you publish.
        </p>
      </div>
      <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card title="Proposed policy" subtitle="Applies to every bathroom">
          <div className="space-y-4">
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => setP({ ...current, bathMax: 3 })}
            >
              Example: max simultaneous bathroom passes {current.bathMax} → 3
            </Button>
            <RuleRow label="Simultaneous bathroom passes" help={`Now ${current.bathMax}${uniform ? "" : " (varies by floor)"}`}>
              <NumberStepper label="Proposed simultaneous bathroom passes" value={p.bathMax} min={1} max={12} onChange={(v) => setP({ ...p, bathMax: v })} />
            </RuleRow>
            <RuleRow label="Bathroom time limit" help={`Now ${current.bathLimit} min`}>
              <NumberStepper label="Proposed bathroom time limit" value={p.bathLimit} min={3} max={20} suffix="min" onChange={(v) => setP({ ...p, bathLimit: v })} />
            </RuleRow>
            <RuleRow label="Default class limit" help={`Now ${current.classLimit}`}>
              <NumberStepper label="Proposed class limit" value={p.classLimit} min={1} max={6} onChange={(v) => setP({ ...p, classLimit: v })} />
            </RuleRow>
            <Field label="Bathroom approval">
              <Select value={p.bathApproval} onChange={(e) => setP({ ...p, bathApproval: e.target.value as Proposal["bathApproval"] })}>
                <option value="teacher">Teacher approval</option>
                <option value="auto">Automatic approval</option>
              </Select>
            </Field>
          </div>
          <div className="mt-5 flex gap-2 border-t border-line pt-4">
            <Button variant="ghost" disabled={!changed} onClick={() => setP(current)}>
              Reset
            </Button>
            <Button className="flex-1" icon={ArrowRight} disabled={!changed} onClick={publish}>
              Publish proposal
            </Button>
          </div>
        </Card>
        <Card title="Current vs proposed" subtitle="Estimated effect per school day unless noted">
          <SimTable cur={cur} next={next} />
          <p className="mt-4 text-xs text-ink-3">
            Pass slots in use count digital passes only. Physical bathroom occupancy also includes people without passes and is measured separately by anonymous counts.
          </p>
        </Card>
      </div>
    </>
  );
}

function SimTable({ cur, next }: { cur: SimResult; next: SimResult }) {
  const rows: { label: string; help: string; a: number; b: number; fmt: (v: number) => string; goodWhenUp?: boolean }[] = [
    { label: "Pending requests blocked right now", help: `Of ${cur.pendingTotal} pending requests, re-checked against the rules`, a: cur.pendingBlocked, b: next.pendingBlocked, fmt: (v) => String(v) },
    { label: "Requests that wait for an open slot", help: "Bathroom requests that find every slot in use", a: cur.waitingRequestsPerDay, b: next.waitingRequestsPerDay, fmt: (v) => v.toFixed(1) },
    { label: "Peak wait for a slot", help: "Average wait in the busiest period", a: cur.peakWaitMin, b: next.peakWaitMin, fmt: (v) => (v >= 15 ? "15+ min" : `${v.toFixed(1)} min`) },
    { label: "Peak bathroom passes in use (per floor)", help: "Congestion pressure from passes", a: cur.peakSlotsInUse, b: next.peakSlotsInUse, fmt: (v) => v.toFixed(1) },
    { label: "Passes past the time limit", help: "Check-ins teachers may need to make", a: cur.overduePerDay, b: next.overduePerDay, fmt: (v) => v.toFixed(1) },
    { label: "Teacher decisions", help: "Routine requests needing a teacher", a: cur.teacherDecisionsPerDay, b: next.teacherDecisionsPerDay, fmt: (v) => Math.round(v).toString() },
    { label: "Overrides likely needed", help: "Approvals over a limit", a: cur.overridesPerDay, b: next.overridesPerDay, fmt: (v) => v.toFixed(1) },
    { label: "Teacher workload", help: "Estimated minutes of attention across all teachers", a: cur.teacherMinutesPerDay, b: next.teacherMinutesPerDay, fmt: (v) => `${Math.round(v)} min` },
  ];
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="text-left text-xs text-ink-3">
          <tr>
            <th className="py-2 pr-3 font-semibold">Measure</th>
            <th className="py-2 pr-3 text-right font-semibold">Current</th>
            <th className="py-2 pr-3 text-right font-semibold">Proposed</th>
            <th className="py-2 text-right font-semibold">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const diff = r.b - r.a;
            const same = Math.abs(diff) < 0.05;
            const better = r.goodWhenUp ? diff > 0 : diff < 0;
            return (
              <tr key={r.label} className="border-t border-line">
                <td className="py-2.5 pr-3">
                  <div className="font-medium text-ink">{r.label}</div>
                  <div className="text-xs text-ink-3">{r.help}</div>
                </td>
                <td className="tabular py-2.5 pr-3 text-right text-ink-2">{r.fmt(r.a)}</td>
                <td className="tabular py-2.5 pr-3 text-right font-semibold text-ink">{r.fmt(r.b)}</td>
                <td className={cx("tabular py-2.5 text-right text-[13px] font-semibold", same ? "text-ink-3" : better ? "text-good-ink" : "text-crit-ink")}>
                  {same ? "—" : `${diff > 0 ? "+" : ""}${Math.abs(diff) >= 10 ? Math.round(diff) : diff.toFixed(1)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

