"use client";

import { Building, CalendarClock, Cctv, CircleCheck, ClipboardList, FlaskConical, GraduationCap, KeyRound, Link2, Lock, Plus, RotateCcw, ShieldCheck, SlidersHorizontal, Trash2, Users } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { ChangeList } from "@/components/change-list";
import { GroupHeading, GroupRow } from "@/components/destination";
import { YourAccount } from "@/components/account";
import { PrivacySafeguards } from "@/components/facility";
import { Field, Select, TextInput, useConfirm, useToast } from "@/components/overlay";
import { DestinationIcon } from "@/components/passes";
import { Badge, Button, Card, cx, FloorDot, NumberStepper, PageHeader, Segmented, Toggle } from "@/components/ui";
import { ADMIN_STAFF, DEFAULT_CAPACITY, DOORWAY_SENSORS, DISTRICT, HALLWAY_ZONES, PERSONA, SCHOOL, SUBSTITUTES, bathroomGroups, classLine, findTeacher, floorShort, getFacility, getStudent, getTeacher, placeGroups } from "@/lib/school";
import { PERMISSION_GROUPS, describeSettingsChange } from "@/lib/settings-history";
import { IDLE_CHOICES, TWO_STEP_TEXT, idleText, signInRules } from "@/lib/sign-in-rules";
import { lingerMinutes } from "@/lib/zones";
import { LingerLimit } from "./hallways";
import { WEEKDAY_LABEL, fromTimeInput, scheduleForDate, toTimeInput, validatePeriods } from "@/lib/schedule";
import type { BellPeriod, BellSchedule, Permissions, Role, Settings, SignInRules, Weekday } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { backFromProvider, Connections } from "@/components/connections";
import { useDemo, useNow, useSession } from "@/state/demo";
import { takeSection } from "@/state/prefill";
import { navigateTo } from "@/state/router";

type Category = "account" | "connections" | "signin" | "school" | "rules" | "bathrooms" | "demo" | "schedules" | "permissions" | "privacy";

const SECTIONS: { value: Category; label: string; description: string; icon: typeof Users; group: "everyday" | "advanced" }[] = [
  { value: "account", label: "Your account", description: "Password, two-step sign-in, devices", icon: KeyRound, group: "everyday" },
  { value: "school", label: "School info", description: "Name, address, time zone", icon: Building, group: "everyday" },
  { value: "rules", label: "Pass rules", description: "Time limits, how many out at once", icon: SlidersHorizontal, group: "everyday" },
  { value: "bathrooms", label: "Bathrooms", description: "Automatic approval, capacity, hallway cameras", icon: Cctv, group: "everyday" },
  { value: "demo", label: "Demo and pause", description: "Pause the simulation, reset the demo", icon: FlaskConical, group: "everyday" },
  { value: "schedules", label: "Bell schedules", description: "Periods and which days use them", icon: CalendarClock, group: "advanced" },
  { value: "permissions", label: "Permissions", description: "What teachers and staff can do", icon: Users, group: "advanced" },
  { value: "connections", label: "Google and Clever", description: "Sign-in and people from your district", icon: Link2, group: "advanced" },
  { value: "signin", label: "Sign-in rules", description: "Automatic sign-out, two-step sign-in", icon: ShieldCheck, group: "advanced" },
  { value: "privacy", label: "Privacy", description: "Data kept, cameras, safeguards", icon: Lock, group: "advanced" },
];

/** Demo accounts have no password, so these are for real schools. */
const ACCOUNT_SECTIONS: Category[] = ["account", "connections", "signin"];

const TIMEZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

function Row({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-ink">{label}</div>
        {description && <div className="mt-0.5 text-[13px] text-ink-3">{description}</div>}
      </div>
      {children}
    </div>
  );
}

/** Confirm with before/after and a required reason, then save and record the change. */
function useAuditedSave() {
  const { state, actions } = useDemo();
  const confirm = useConfirm();
  const toast = useToast();
  /** `saved` names what was changed, for the message shown afterwards. */
  return async (opts: { title: string; patch: Partial<Settings>; saved: string }) => {
    const r = await confirm({
      title: opts.title,
      body: (
        <>
          <ChangeList entries={describeSettingsChange(state.settings, { ...state.settings, ...opts.patch })} />
          <p className="mt-2">Applies immediately to every role and is saved in the change history.</p>
        </>
      ),
      confirmLabel: "Save change",
      reason: { label: "Reason for the change", required: true, suggestions: ["Admin team decision", "Requested by the principal", "Correcting a mistake"] },
    });
    if (!r.ok) return false;
    actions.updateSettings(opts.patch, r.reason);
    toast(`${opts.saved} saved`);
    return true;
  };
}

function SaveBar({ dirty, onDiscard, onSave, error }: { dirty: boolean; onDiscard: () => void; onSave: () => void; error?: string | null }) {
  if (!dirty) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
      {error && (
        <span className="mr-auto text-[13px] text-crit-ink" role="alert">
          {error}
        </span>
      )}
      <Button variant="secondary" onClick={onDiscard}>
        Discard
      </Button>
      <Button onClick={onSave} disabled={!!error}>
        Save changes
      </Button>
    </div>
  );
}

/* --------------------------------- General -------------------------------- */

function SchoolInfo() {
  const demo = useSession().demo;
  const { state } = useDemo();
  const g = state.settings.general;
  const save = useAuditedSave();
  const [d, setD] = useState(g);
  const dirty = JSON.stringify(d) !== JSON.stringify(g);
  const error = !d.schoolName.trim() ? "School name is required." : d.operatingEnd <= d.operatingStart ? "Operating hours must end after they start." : null;
  return (
    <Card title="School" subtitle="Name, time zone, building hours and identifiers" icon={Building}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="School name">
          <TextInput value={d.schoolName} onChange={(e) => setD({ ...d, schoolName: e.target.value })} />
        </Field>
        <Field label="Time zone" hint={demo ? "Labels reports. The demo clock follows your device's clock." : "Passes, class periods and reports use this time."}>
          <Select value={d.timezone} onChange={(e) => setD({ ...d, timezone: e.target.value })}>
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z.replace("_", " ")}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Building opens" hint="Shown to students in Guidelines.">
          <TextInput type="time" value={toTimeInput(d.operatingStart)} onChange={(e) => setD({ ...d, operatingStart: fromTimeInput(e.target.value) ?? d.operatingStart })} />
        </Field>
        <Field label="Building closes">
          <TextInput type="time" value={toTimeInput(d.operatingEnd)} onChange={(e) => setD({ ...d, operatingEnd: fromTimeInput(e.target.value) ?? d.operatingEnd })} />
        </Field>
        <Field label="Academic year">
          <TextInput value={d.academicYear} onChange={(e) => setD({ ...d, academicYear: e.target.value })} />
        </Field>
      </div>
      <dl className="mt-5 grid gap-x-6 gap-y-2 rounded-xl bg-canvas p-4 text-[13px] sm:grid-cols-2">
        {(
          [
            ["School ID", SCHOOL.id, true],
            ["School code", SCHOOL.code, true],
            ["District", DISTRICT.name, false],
            ["District ID", DISTRICT.id, true],
          ] as const
        ).map(([k, v, mono]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-ink-3">{k}</dt>
            <dd className={mono ? "font-mono text-ink" : "text-right text-ink"}>{v}</dd>
          </div>
        ))}
        <div className="text-xs text-ink-3 sm:col-span-2">
          Every pass, alert, history entry and setting is stored under school ID <span className="font-mono">{SCHOOL.id}</span>. {demo ? "Each demo school has its own." : "Another school can never see or change it."}
        </div>
      </dl>
      <SaveBar
        dirty={dirty}
        error={error}
        onDiscard={() => setD(g)}
        onSave={() => save({ title: "Save school information?", patch: { general: d }, saved: "School information" })}
      />
    </Card>
  );
}

function BellSchedules() {
  const { state, actions } = useDemo();
  const now = useNow();
  const sched = state.settings.schedule;
  const save = useAuditedSave();
  const confirm = useConfirm();
  const toast = useToast();
  const [selected, setSelected] = useState(() => scheduleForDate(sched, now).id);
  const current = sched.schedules.find((s) => s.id === selected) ?? sched.schedules[0];
  const [draft, setDraft] = useState<BellSchedule>(current);
  const [draftOf, setDraftOf] = useState<BellSchedule>(current);
  if (draftOf !== current) {
    // the stored schedule changed (selection, save or reset): start a fresh draft
    setDraftOf(current);
    setDraft(current);
  }
  const today = scheduleForDate(sched, now);
  const dirty = JSON.stringify(draft) !== JSON.stringify(current);
  const error = !draft.name.trim() ? "The schedule needs a name." : validatePeriods(draft.periods);
  const usedOn = (Object.keys(sched.weekdays) as Weekday[]).filter((w) => sched.weekdays[w] === current.id);

  const setPeriod = (i: number, patch: Partial<BellPeriod>) => setDraft({ ...draft, periods: draft.periods.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const addPeriod = () => {
    const last = [...draft.periods].sort((a, b) => a.start - b.start).at(-1);
    const start = last ? last.end + 5 : 8 * 60;
    const n = draft.periods.length + 1;
    setDraft({ ...draft, periods: [...draft.periods, { id: `x${Date.now().toString(36)}`, label: `Period ${n}`, short: `P${n}`, start, end: start + 45, kind: "class" }] });
  };
  const duplicate = () => {
    const copy: BellSchedule = { ...current, id: `sched-${Date.now().toString(36)}`, name: `${current.name} (copy)`, periods: current.periods.map((p) => ({ ...p })) };
    actions.updateSettings({ schedule: { ...sched, schedules: [...sched.schedules, copy] } }, `Copied from ${current.name}`);
    setSelected(copy.id);
    toast(`Created “${copy.name}”`);
  };
  const remove = async () => {
    const r = await confirm({
      title: `Delete “${current.name}”?`,
      body: "The schedule is removed for every role. This is recorded in the change history.",
      confirmLabel: "Delete schedule",
      tone: "danger",
      reason: { label: "Reason", required: true },
    });
    if (!r.ok) return;
    const schedules = sched.schedules.filter((s) => s.id !== current.id);
    actions.updateSettings({ schedule: { ...sched, schedules } }, r.reason);
    setSelected(schedules[0].id);
    toast(`Deleted “${current.name}”`);
  };

  return (
    <Card
      title="Bell schedules"
      subtitle={`Today (${new Date(now).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" })}) runs “${today.name}”. Editing today's schedule moves the school clock's current and next period right away.`}
      icon={CalendarClock}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Schedule" className="min-w-[220px] flex-1">
          <Select value={current.id} onChange={(e) => setSelected(e.target.value)}>
            {sched.schedules.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="secondary" icon={Plus} onClick={duplicate} disabled={dirty}>
          Duplicate
        </Button>
        <Button
          variant="secondary"
          icon={Trash2}
          onClick={remove}
          disabled={dirty || usedOn.length > 0 || sched.schedules.length <= 1}
          title={usedOn.length ? "Assigned to a weekday. Reassign the weekday first." : undefined}
        >
          Delete
        </Button>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">
        {usedOn.length ? `Used on ${usedOn.map((w) => WEEKDAY_LABEL[w]).join(", ")}.` : "Not assigned to any weekday."}
        {current.id === today.id && <Badge tone="brand">In use today</Badge>}
      </p>

      <Field label="Schedule name" className="mt-4 max-w-sm">
        <TextInput value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </Field>

      <div className="relative mt-4 overflow-x-auto scroll-thin">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="pb-2 font-semibold">Period name</th>
              <th scope="col" className="pb-2 font-semibold">Short</th>
              <th scope="col" className="pb-2 font-semibold">Starts</th>
              <th scope="col" className="pb-2 font-semibold">Ends</th>
              <th scope="col" className="pb-2 font-semibold">Type</th>
              <th scope="col" className="pb-2">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {draft.periods.map((p, i) => (
              <tr key={p.id} className="border-t border-line">
                <td className="py-2 pr-2">
                  <TextInput aria-label={`Period ${i + 1} name`} value={p.label} onChange={(e) => setPeriod(i, { label: e.target.value })} className="h-9" />
                </td>
                <td className="py-2 pr-2">
                  <TextInput aria-label={`Period ${i + 1} short name`} value={p.short} maxLength={6} onChange={(e) => setPeriod(i, { short: e.target.value })} className="h-9 w-20" />
                </td>
                <td className="py-2 pr-2">
                  <TextInput aria-label={`Period ${i + 1} start`} type="time" value={toTimeInput(p.start)} onChange={(e) => setPeriod(i, { start: fromTimeInput(e.target.value) ?? p.start })} className="h-9 w-32" />
                </td>
                <td className="py-2 pr-2">
                  <TextInput aria-label={`Period ${i + 1} end`} type="time" value={toTimeInput(p.end)} onChange={(e) => setPeriod(i, { end: fromTimeInput(e.target.value) ?? p.end })} className="h-9 w-32" />
                </td>
                <td className="py-2 pr-2">
                  <Select aria-label={`Period ${i + 1} type`} value={p.kind} onChange={(e) => setPeriod(i, { kind: e.target.value as BellPeriod["kind"] })} className="h-9 w-28">
                    <option value="class">Class</option>
                    <option value="lunch">Lunch</option>
                  </Select>
                </td>
                <td className="py-2 text-right">
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, periods: draft.periods.filter((_, j) => j !== i) })}
                    className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-crit-bg hover:text-crit-ink"
                    aria-label={`Remove ${p.label || `period ${i + 1}`}`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="secondary" size="sm" icon={Plus} className="mt-3" onClick={addPeriod}>
        Add period
      </Button>
      <p className="mt-3 text-xs text-ink-3">Passing time is the gap between periods. Period rules (first period, lunch, dismissal) follow these times automatically.</p>
      <SaveBar
        dirty={dirty}
        error={error}
        onDiscard={() => setDraft(current)}
        onSave={() =>
          save({
            title: `Save “${draft.name}”?`,
            patch: { schedule: { ...sched, schedules: sched.schedules.map((s) => (s.id === current.id ? { ...draft, periods: [...draft.periods].sort((a, b) => a.start - b.start) } : s)) } },
            saved: `Bell schedule: ${draft.name}`,
          })
        }
      />
    </Card>
  );
}

function WeekdayAssignment() {
  const { state } = useDemo();
  const sched = state.settings.schedule;
  const save = useAuditedSave();
  const base = { weekdays: sched.weekdays, dismissal: sched.dismissalWindowMin };
  const [d, setD] = useState(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  return (
    <Card title="Schedule by weekday" subtitle="Different days can run different bell schedules" icon={CalendarClock}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {(Object.keys(WEEKDAY_LABEL) as Weekday[]).map((w) => (
          <Field key={w} label={WEEKDAY_LABEL[w]}>
            <Select value={d.weekdays[w]} onChange={(e) => setD({ ...d, weekdays: { ...d.weekdays, [w]: e.target.value } })}>
              {sched.schedules.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
      <Row label="Dismissal window" description="The final minutes of the last period, when dismissal rules apply.">
        <NumberStepper label="Dismissal window" value={d.dismissal} min={0} max={30} step={5} suffix="min" onChange={(v) => setD({ ...d, dismissal: v })} />
      </Row>
      <SaveBar
        dirty={dirty}
        onDiscard={() => setD(base)}
        onSave={() =>
          save({
            title: "Save weekday schedules?",
            patch: { schedule: { ...sched, weekdays: d.weekdays, dismissalWindowMin: d.dismissal } },
            saved: "Weekday schedule assignment",
          })
        }
      />
    </Card>
  );
}

/* -------------------------------- Pass rules ------------------------------- */

function RulesCategory() {
  const { state } = useDemo();
  const s = state.settings;
  const rows: [string, string][] = [
    ["Request expires after", `${s.pendingExpiryMinutes} min without a response`],
    ["Students out at once, per class", String(s.classPassLimit)],
    ["Active passes school-wide", String(s.maxSchoolwidePasses)],
    ["Reminder", `${s.escalation.reminderBeforeMin} min before the time limit`],
    ["Unresolved after", `${s.escalation.unresolvedAfterMin} min past the time limit`],
    ["Return confirmation", `requested within ${s.escalation.returnConfirmMin} min`],
  ];
  return (
    <div className="space-y-6">
      <Card
        title="Pass rules"
        subtitle="Every pass rule lives in Policies: school-wide defaults, period rules, grade rules and student exceptions."
        icon={SlidersHorizontal}
        action={
          <Button size="sm" onClick={() => navigateTo("policies")}>
            Open Policies
          </Button>
        }
      >
        <dl className="divide-y divide-line text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex flex-wrap justify-between gap-3 py-2.5">
              <dt className="text-ink-3">{k}</dt>
              <dd className="font-medium text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Destination limits" subtitle="Time limit, simultaneous limit and approval for each destination" icon={ClipboardList}>
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead className="text-left text-xs text-ink-2">
              <tr>
                <th scope="col" className="pb-2 font-semibold">Destination</th>
                <th scope="col" className="pb-2 text-right font-semibold">Time limit</th>
                <th scope="col" className="pb-2 text-right font-semibold">At once</th>
                <th scope="col" className="pb-2 pl-4 font-semibold">Approval</th>
              </tr>
            </thead>
            <tbody>
              {placeGroups().map((g) => (
                <Fragment key={g.key}>
                  <GroupRow label={g.label} colSpan={4} className="px-2" />
                  {g.places.map((d) => {
                    const p = s.policies[d.id];
                    return (
                      <tr key={d.id} className="border-t border-line">
                        <td className="py-2">
                          <span className="flex items-center gap-2 font-medium text-ink">
                            <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                            {d.name}
                            {!p.enabled && <Badge tone="muted">Not offered</Badge>}
                          </span>
                        </td>
                        <td className="tabular py-2 text-right">{p.timeLimitMin} min</td>
                        <td className="tabular py-2 text-right">{p.maxConcurrent}</td>
                        <td className="py-2 pl-4">{p.approval === "teacher" ? "Teacher approves" : "Automatic"}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-ink-3">Edit these in Policies (School-wide tab), from a bathroom card on the Bathrooms page, or in Building → Destinations.</p>
      </Card>
    </div>
  );
}

/* --------------------------- Automatic approval --------------------------- */

/** Occupancy-based automatic bathroom approval: the central rule of the request flow. */
export function AutoApprovalCard() {
  const demo = useSession().demo;
  const { state } = useDemo();
  const save = useAuditedSave();
  const base = state.settings.autoApproval;
  const [d, setD] = useState(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  return (
    <Card
      title="Automatic bathroom approval"
      subtitle="RealPass checks school rules and how many people are inside, then approves bathroom requests on its own when there is room."
      icon={CircleCheck}
    >
      <ol className="mb-2 grid gap-2 text-[13px] text-ink-2 sm:grid-cols-3">
        <li className="rounded-lg bg-canvas p-3"><span className="font-semibold text-ink">1. Rules.</span> Pass limits, periods, grades and closures are checked first.</li>
        <li className="rounded-lg bg-canvas p-3"><span className="font-semibold text-ink">2. Room inside.</span> The anonymous occupancy count is compared with the bathroom&apos;s limit.</li>
        <li className="rounded-lg bg-canvas p-3"><span className="font-semibold text-ink">3. Decision.</span> Room: approved instantly. Full or unsure: handled the way you choose below.</li>
      </ol>
      <div className="divide-y divide-line">
        <Toggle
          checked={d.enabled}
          onChange={(v) => setD({ ...d, enabled: v })}
          label="Approve bathroom requests automatically"
          description="When off, every bathroom request waits for a teacher."
        />
        <Row label="When the bathroom is full" description="Full means the count has reached the limit set under Bathroom capacity.">
          <Segmented
            label="When the bathroom is full"
            size="sm"
            value={d.whenFull}
            onChange={(v) => setD({ ...d, whenFull: v })}
            options={[
              { value: "teacher", label: "Teacher decides" },
              { value: "wait", label: "Student waits" },
            ]}
          />
        </Row>
        <Row
          label="When the sensor count is unsure"
          description="Safe fallback: RealPass never assumes a bathroom is empty. “Pass limits only” approves if active passes are under the limit."
        >
          <Segmented
            label="When the sensor count is unsure"
            size="sm"
            value={d.whenSensorUnreliable}
            onChange={(v) => setD({ ...d, whenSensorUnreliable: v })}
            options={[
              { value: "teacher", label: "Teacher decides" },
              { value: "passes-only", label: "Pass limits only" },
            ]}
          />
        </Row>
        <Row label="Sensor accuracy needed" description="Counts below this accuracy are treated as unsure.">
          <Segmented
            label="Sensor accuracy needed"
            size="sm"
            value={d.minAccuracy}
            onChange={(v) => setD({ ...d, minAccuracy: v })}
            options={[
              { value: "medium", label: "Medium or high" },
              { value: "high", label: "High only" },
            ]}
          />
        </Row>
        <Toggle
          checked={d.staffCanApproveFull}
          onChange={(v) => setD({ ...d, staffCanApproveFull: v })}
          label="Staff can approve when a bathroom is full"
          description="A manual approval over the limit asks for a reason and is saved in the change history."
        />
      </div>
      <p className="mt-2 text-xs text-ink-3">
        {demo ? "Occupancy counts in this demo are simulated. With real" : "With"} doorway sensors, accuracy depends on the hardware and how it is installed.
      </p>
      <SaveBar
        dirty={dirty}
        onDiscard={() => setD(base)}
        onSave={() =>
          save({
            title: "Save automatic approval settings?",
            patch: { autoApproval: d },
            saved: "Automatic bathroom approval",
          })
        }
      />
    </Card>
  );
}

/* -------------------------------- Facilities ------------------------------- */

function HallwayCamerasCard() {
  const { state } = useDemo();
  const session = useSession();
  return (
    <Card title="Hallway cameras" icon={Cctv}>
      <p className="text-[13px] text-ink-2">
        {session.simMode === "simulated" ? "Simulated" : "Connected"} cameras watch {HALLWAY_ZONES.length} public hallway and stairwell areas and time how long anonymous people stay. During class, anyone staying past this
        limit raises an alert for staff to walk by. It never identifies anyone.
      </p>
      <div className="mt-3">
        <LingerLimit />
      </div>
      <p className="mt-2 text-xs text-ink-3">Currently {lingerMinutes(state.settings)} minutes. Changes are saved in the change history.</p>
    </Card>
  );
}

function FacilitiesCategory() {
  const { state } = useDemo();
  const s = state.settings;
  const save = useAuditedSave();
  const base = { cap: s.facilityCapacity, busy: s.busyThresholdPct, congested: s.congestedThresholdPct };
  const [d, setD] = useState(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  return (
    <div className="space-y-6">
      <Card title="Bathroom capacity and congestion" subtitle="Used by the anonymous occupancy estimates, alerts and availability levels" icon={Cctv}>
        <div className="space-y-5">
          {bathroomGroups().map((g) => (
            <section key={g.key} aria-label={g.label}>
              <GroupHeading>{g.label}</GroupHeading>
              <div className="divide-y divide-line border-t border-line">
                {g.ids.map(getFacility).map((f) => (
                  <Row key={f.id} label={f.name} description={`Estimated safe occupancy · default ${DEFAULT_CAPACITY[f.id]}`}>
                    <span className="flex items-center gap-3">
                      <FloorDot floor={f.floor} />
                      <NumberStepper label={`${f.name} capacity`} value={d.cap[f.id]} min={1} max={16} suffix={d.cap[f.id] === 1 ? "person" : "people"} onChange={(v) => setD({ ...d, cap: { ...d.cap, [f.id]: v } })} />
                    </span>
                  </Row>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className="mt-5 divide-y divide-line border-t border-line">
          <Row label="Busy threshold" description="Utilization at which a bathroom is marked busy.">
            <NumberStepper label="Busy threshold" value={d.busy} min={20} max={d.congested - 5} step={5} suffix="%" onChange={(v) => setD({ ...d, busy: v })} />
          </Row>
          <Row label="Congested threshold" description="Utilization at which a bathroom is marked congested and an alert is raised.">
            <NumberStepper label="Congested threshold" value={d.congested} min={d.busy + 5} max={100} step={5} suffix="%" onChange={(v) => setD({ ...d, congested: v })} />
          </Row>
        </div>
        <SaveBar
          dirty={dirty}
          onDiscard={() => setD(base)}
          onSave={() =>
            save({
              title: "Save facility thresholds?",
              patch: { facilityCapacity: d.cap, busyThresholdPct: d.busy, congestedThresholdPct: d.congested },
              saved: "Facility capacity and thresholds",
            })
          }
        />
      </Card>
      <Card
        title="Destinations"
        subtitle="Open, close or edit destinations in Building"
        icon={Building}
        action={
          <Button size="sm" variant="secondary" onClick={() => navigateTo("building")}>
            Open Building
          </Button>
        }
      >
        <div className="space-y-5">
          {placeGroups().map((g) => (
            <section key={g.key} aria-label={g.label}>
              <GroupHeading>{g.label}</GroupHeading>
              <ul className="divide-y divide-line border-t border-line text-sm">
                {g.places.map((x) => {
                  const p = s.policies[x.id];
                  return (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span className="flex items-center gap-2 font-medium text-ink">
                        <DestinationIcon id={x.id} className="size-4 text-ink-3" />
                        {x.name}
                      </span>
                      <Badge tone={!p.enabled ? "muted" : p.status === "available" ? "good" : p.status === "closed" ? "crit" : "warn"}>
                        {!p.enabled ? "Not offered" : p.status === "available" ? "Available" : p.status === "closed" ? "Closed" : "Temporarily unavailable"}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------- Permissions ------------------------------- */

function PermissionsCategory() {
  const { state, actions } = useDemo();
  const confirm = useConfirm();
  const toast = useToast();
  const perms = state.settings.permissions;
  const toggle = async (key: keyof Permissions, label: string, group: string, value: boolean) => {
    const r = await confirm({
      title: `${value ? "Allow" : "Remove"} for ${group.toLowerCase()}: ${label.toLowerCase()}?`,
      body: "Takes effect immediately for everyone in that role and is recorded in the change history.",
      confirmLabel: value ? "Allow" : "Remove permission",
      tone: value ? "primary" : "danger",
      reason: { label: "Reason", required: true, suggestions: ["Admin team decision", "Pilot program", "Requested by staff"] },
    });
    if (!r.ok) return;
    actions.updateSettings({ permissions: { ...perms, [key]: value } }, r.reason);
    toast(`${group}: ${label} ${value ? "allowed" : "removed"}`);
  };
  return (
    <div className="space-y-6">
      <Card title="Administrator roles" subtitle="Fictional staff and what each role manages" icon={ShieldCheck} bodyClassName="px-0 pb-2">
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full min-w-[620px] text-[13px]">
            <thead className="bg-canvas text-left text-xs text-ink-2">
              <tr>
                <th scope="col" className="px-5 py-2 font-semibold">Name</th>
                <th scope="col" className="px-3 py-2 font-semibold">Role</th>
                <th scope="col" className="px-3 py-2 font-semibold">Scope</th>
                <th scope="col" className="px-5 py-2 font-semibold">Manages</th>
              </tr>
            </thead>
            <tbody>
              {ADMIN_STAFF.map((a) => (
                <tr key={a.name} className="border-t border-line align-top">
                  <td className="px-5 py-2.5 font-medium text-ink">
                    <span className="flex flex-wrap items-center gap-2">
                      {a.name}
                      {a.name === PERSONA.admin.name && <Badge tone="brand">You</Badge>}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">{a.role}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={a.scope === "District" ? "navy" : "neutral"}>{a.scope}</Badge>
                  </td>
                  <td className="px-5 py-2.5 text-ink-2">{a.capabilities.join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 pt-3 text-xs text-ink-3">
          The district administrator role is the starting point for managing several schools. This prototype configures one school, and the role list is display only.
        </p>
      </Card>
      {PERMISSION_GROUPS.map((g) => (
        <Card key={g.title} title={g.title} icon={g.title === "Students" ? GraduationCap : Users} subtitle={g.title === "Substitutes" ? `Applies during coverage mode (${SUBSTITUTES.join(", ")})` : undefined}>
          <div className="divide-y divide-line">
            {g.items.map((it) => (
              <Toggle key={it.key} label={it.label} description={it.description} checked={perms[it.key] ?? false} onChange={(v) => toggle(it.key, it.label, g.title, v)} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

/* --------------------------------- Privacy -------------------------------- */

function PrivacyCategory() {
  const demo = useSession().demo;
  const { state, actions } = useDemo();
  const p = state.settings.privacy;
  const perms = state.settings.permissions;
  const save = useAuditedSave();
  const confirm = useConfirm();
  const toast = useToast();
  const base = { pass: p.passRecordRetentionDays, events: p.anonymousEventRetentionHours, audit: p.auditRetentionYears };
  const [d, setD] = useState(base);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const setDetail = async (v: "level" | "percent") => {
    if (v === p.studentOccupancyDetail) return;
    const r = await confirm({
      title: "Change what students see?",
      body: v === "percent" ? "Students will see occupancy as a percent of capacity." : "Students will see only Open, Busy or Crowded.",
      confirmLabel: "Save",
      reason: { label: "Reason", required: true },
    });
    if (!r.ok) return;
    actions.updateSettings({ privacy: { ...p, studentOccupancyDetail: v } }, r.reason);
    toast("Student occupancy detail saved");
  };
  const access: [string, string, string, string][] = [
    ["Pass records", "Own passes only", "Their class and any class they cover", "All students"],
    ["Pass history", "Own history", perms.substituteViewHistory ? "Their class, substitutes included" : "Their class; not substitutes", "All students"],
    [
      "Anonymous occupancy",
      !perms.studentSeeOccupancy ? "Hidden" : p.studentOccupancyDetail === "level" ? "Busy level only" : "Percent of capacity",
      perms.teacherSeeOccupancy ? "Numbers and levels" : "Levels only",
      "Numbers, events and sensor accuracy",
    ],
    ["Change history", "No access", "No access", "Read only (append-only)"],
    ["Camera images and video", "Never reach RealPass", "Never reach RealPass", "Never reach RealPass"],
    ["Whose a finished bathroom pass was", "Own passes of today", "Hidden after 15 minutes, erased after a day", "Hidden after 15 minutes, erased after a day"],
  ];
  return (
    <div className="space-y-6">
      <Card title="Data retention" subtitle="How long each kind of record is kept" icon={Lock}>
        <div className="divide-y divide-line">
          <Row label="Pass records" description="Requests, approvals, returns and their history.">
            <NumberStepper label="Pass record retention" value={d.pass} min={30} max={730} step={30} suffix="days" onChange={(v) => setD({ ...d, pass: v })} />
          </Row>
          <Row label="Anonymous entrance events" description="Single entry and exit counts at a doorway, without names.">
            <NumberStepper label="Anonymous event retention" value={d.events} min={1} max={168} suffix="hours" onChange={(v) => setD({ ...d, events: v })} />
          </Row>
          <Row label="Change history" description="Staff actions on passes, policies and settings.">
            <NumberStepper label="Audit retention" value={d.audit} min={1} max={10} suffix="years" onChange={(v) => setD({ ...d, audit: v })} />
          </Row>
        </div>
        <p className="mt-2 text-xs text-ink-3">{demo ? "The demo holds a single school day, so these values are stored and shown, but no records age out during a session." : "Older records are deleted automatically, once an hour. Deleted records can't be brought back."}</p>
        <SaveBar
          dirty={dirty}
          onDiscard={() => setD(base)}
          onSave={() =>
            save({
              title: "Save retention periods?",
              patch: { privacy: { ...p, passRecordRetentionDays: d.pass, anonymousEventRetentionHours: d.events, auditRetentionYears: d.audit } },
              saved: "Data retention",
            })
          }
        />
      </Card>

      <Card title="Access controls" subtitle="Who can see what" icon={Users} bodyClassName="px-0 pb-2">
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full min-w-[620px] text-[13px]">
            <thead className="bg-canvas text-left text-xs text-ink-2">
              <tr>
                <th scope="col" className="px-5 py-2 font-semibold">Data</th>
                <th scope="col" className="px-3 py-2 font-semibold">Students</th>
                <th scope="col" className="px-3 py-2 font-semibold">Teachers</th>
                <th scope="col" className="px-5 py-2 font-semibold">Administrators</th>
              </tr>
            </thead>
            <tbody>
              {access.map(([k, a, b, c]) => (
                <tr key={k} className="border-t border-line">
                  <th scope="row" className="px-5 py-2.5 text-left font-medium text-ink">
                    {k}
                  </th>
                  <td className="px-3 py-2.5 text-ink-2">{a}</td>
                  <td className="px-3 py-2.5 text-ink-2">{b}</td>
                  <td className="px-5 py-2.5 text-ink-2">{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 pt-3 text-xs text-ink-3">Teacher and substitute access follows Permissions. Every staff change is written to the change history, which cannot be edited or deleted.</p>
      </Card>

      <Card title="Anonymous occupancy" subtitle="How bathroom occupancy is measured and shown" icon={Cctv}>
        <Row label="What students see" description="Students never see who is anywhere. Choose how much detail the availability display shows.">
          <Segmented<"level" | "percent">
            label="Student occupancy detail"
            value={p.studentOccupancyDetail}
            onChange={setDetail}
            options={[
              { value: "level", label: "Level only" },
              { value: "percent", label: "Percent" },
            ]}
          />
        </Row>
        <div className="mt-2">
          <PrivacySafeguards columns={2} />
        </div>
        <p className="mt-3 text-xs text-ink-3">
          These safeguards are part of the design and cannot be turned off: cameras only in shared areas such as hallways and stairwells, never in or at the entrance of a bathroom; bathrooms only have a doorway sensor without a camera; no images stored; no facial recognition or
          biometrics; counts are never matched to a pass or a student.
        </p>
      </Card>
    </div>
  );
}

/* ------------------------------ Sign-in rules ------------------------------ */

const IDLE_ROLES: { role: Role; label: string; hint: string }[] = [
  { role: "admin", label: "Administrators", hint: "They can see and change everything, so keep this short." },
  { role: "teacher", label: "Teachers", hint: "Long enough to get through a morning." },
  { role: "monitor", label: "Hall monitors", hint: "They only see who is out right now." },
  { role: "student", label: "Students", hint: "Shorter if students share computers." },
];

function SignInRulesCategory() {
  const { state } = useDemo();
  const session = useSession();
  const save = useAuditedSave();
  const saved = signInRules(state.settings.signIn);
  const [d, setD] = useState(saved);
  const dirty = JSON.stringify(d) !== JSON.stringify(saved);
  return (
    <Card title="Sign-in rules" subtitle="Protects accounts when someone walks away from a computer or a password is stolen" icon={ShieldCheck}>
      <div className="divide-y divide-line">
        {IDLE_ROLES.map((r) => (
          <Row key={r.role} label={`Sign out ${r.label.toLowerCase()} after no activity`} description={r.hint}>
            <Select aria-label={`Sign out ${r.label.toLowerCase()} after`} className="w-40" value={d.idleMinutes[r.role]} onChange={(e) => setD({ ...d, idleMinutes: { ...d.idleMinutes, [r.role]: Number(e.target.value) } })}>
              {[...new Set([...IDLE_CHOICES, saved.idleMinutes[r.role]])].sort((a, b) => a - b).map((m) => (
                <option key={m} value={m}>
                  {idleText(m)}
                </option>
              ))}
            </Select>
          </Row>
        ))}
        <Row
          label="Two-step sign-in"
          description={
            session.twoStepAvailable
              ? "A code from the person's phone, after their password. Turn it on for your own account first."
              : "Not available yet: this RealPass server hasn't been set up for it. Whoever runs the server can turn it on."
          }
        >
          <Select aria-label="Who must use two-step sign-in" className="w-64" disabled={!session.twoStepAvailable} value={d.twoStep} onChange={(e) => setD({ ...d, twoStep: e.target.value as SignInRules["twoStep"] })}>
            {(Object.keys(TWO_STEP_TEXT) as SignInRules["twoStep"][]).map((k) => (
              <option key={k} value={k}>
                {TWO_STEP_TEXT[k]}
              </option>
            ))}
          </Select>
        </Row>
      </div>
      <p className="mt-3 text-xs text-ink-3">Everyone is also signed out 12 hours after signing in, however active they are.</p>
      <SaveBar dirty={dirty} onDiscard={() => setD(saved)} onSave={() => void save({ title: "Change the sign-in rules?", patch: { signIn: d }, saved: "Sign-in rules" })} />
    </Card>
  );
}

/* ------------------------------ Demo controls ------------------------------ */

function DemoControls() {
  const { state, actions } = useDemo();
  const confirm = useConfirm();
  const toast = useToast();
  const s = state.settings;
  return (
    <Card title="Demo controls" subtitle="These shape the simulation for every role." icon={FlaskConical}>
      <div className="divide-y divide-line">
        <Row label="Simulated teacher response" description="How long before a simulated teacher answers the student's request. Turn it off to approve as the teacher yourself.">
          <Segmented<string>
            label="Simulated teacher response"
            value={String(s.autoDecideSeconds)}
            onChange={(v) => actions.updateSettings({ autoDecideSeconds: Number(v) }, "Changed from demo controls")}
            options={[
              { value: "0", label: "Off" },
              { value: "15", label: "15 s" },
              { value: "30", label: "30 s" },
              { value: "60", label: "60 s" },
            ]}
          />
        </Row>
        {state.role === "admin" && (
        <Row label="Request expiration" description="Pending requests expire when nobody responds in time. Recorded in the change history.">
            <Segmented<string>
              label="Request expiration"
              value={String(s.pendingExpiryMinutes)}
              onChange={(v) =>
                actions.updateSettings({ pendingExpiryMinutes: Number(v) }, "Changed from demo controls")
              }
              options={[1, 2, 5, 10, 15].map((m) => ({ value: String(m), label: `${m} min` }))}
            />
          </Row>
        )}
        <Toggle
          label="Pause simulation"
          description="Stops new simulated activity: other classes' passes, AI alerts, chat messages and camera counts. Clocks and pass timers keep running."
          checked={s.simulationPaused}
          onChange={(v) => actions.setPaused(v)}
        />
        <Toggle
          label="Simulated AI alerts"
          description="Lets RealPass raise simulated pattern alerts from pass requests and anonymous hallway counts. Overdue and return alerts from pass records always stay on."
          checked={s.aiAlerts}
          onChange={(v) =>
            actions.updateSettings({ aiAlerts: v }, "Changed from demo controls")
          }
        />
        <Toggle label="Background school activity" description="Other classes request, receive and return passes on their own." checked={s.backgroundActivity} onChange={(v) => actions.updateSettings({ backgroundActivity: v }, "Changed from demo controls")} />
        <Toggle
          label="Simulated sensors and cameras"
          description={`Makes up anonymous counts for the simulated doorway sensors (${DOORWAY_SENSORS.map((c) => c.id).join(", ")}) and the simulated hallway cameras.`}
          checked={s.cameraFeedRunning}
          onChange={(v) =>
            actions.updateSettings({ cameraFeedRunning: v }, "Changed from demo controls")
          }
        />
        <Row label="Reset demo data" description="Restore all passes, alerts, audit history and settings, and restart the school clock at 10:02 AM.">
          <Button
            variant="secondary"
            icon={RotateCcw}
            onClick={async () => {
              const r = await confirm({
                title: "Reset the demo?",
                body: "Every role returns to the starting state. Passes, changes and audit history from this session are cleared.",
                confirmLabel: "Reset demo",
                tone: "danger",
              });
              if (!r.ok) return;
              actions.reset();
              toast("Demo reset to the start of the scenario", "info");
            }}
          >
            Reset demo data
          </Button>
        </Row>
      </div>
    </Card>
  );
}

/* --------------------------- Student and teacher --------------------------- */

function ProfileCard() {
  const { state } = useDemo();
  const session = useSession();
  const caps = useCapabilities();
  let rows: [string, string][];
  let title: string;
  if (state.role === "student") {
    const st = getStudent(PERSONA.studentId);
    title = "Student profile";
    rows = [
      ["Name", `${st.firstName} ${st.lastName}`],
      ["Grade", String(st.grade)],
      ["Homeroom", classLine(findTeacher(st.teacherId))],
      ["School", state.settings.general.schoolName],
    ];
  } else if (state.role === "teacher") {
    const t = getTeacher(PERSONA.teacherId);
    title = "Teacher profile";
    rows = [
      ["Name", caps.substitute ? `${caps.substitute} (substitute for ${t.displayName})` : t.displayName],
      ["Subject", t.subject],
      ["Room", `${t.room} · ${floorShort(t.floor).toLowerCase()}`],
      ["School", state.settings.general.schoolName],
    ];
  } else if (state.role === "monitor") {
    title = "Hall monitor profile";
    rows = [
      ["Name", PERSONA.monitor?.name ?? "Hall monitor"],
      ["School", state.settings.general.schoolName],
    ];
  } else {
    title = "Administrator profile";
    rows = [
      ["Name", PERSONA.admin.name],
      ["Title", PERSONA.admin.title],
      ["School", state.settings.general.schoolName],
      ["Enrollment", SCHOOL.enrollment.toLocaleString()],
    ];
  }
  return (
    <Card title={title} icon={state.role === "admin" ? ShieldCheck : state.role === "student" ? GraduationCap : Users}>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2.5">
            <dt className="text-ink-3">{k}</dt>
            <dd className="text-right font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {session.demo && <p className="mt-3 text-xs text-ink-3">Fictional demo persona. Switch roles from the top bar.</p>}
    </Card>
  );
}

function StudentPrivacy() {
  return (
    <Card title="Your data in RealPass" icon={ShieldCheck}>
      <ul className="space-y-3 text-[13px] text-ink-2">
        <li>
          <span className="font-semibold text-ink">Pass records</span>: destination, reason, request time, approval and return time. Your teacher and school administrators
          can see them. While you are out, other teachers and hall monitors can see your name, where you are going and how long you have been out, but not the reason.
        </li>
        <li>
          <span className="font-semibold text-ink">How busy places are</span>: comes from anonymous counts at bathroom entrances. They never identify you and are never linked
          to your passes.
        </li>
        <li>
          <span className="font-semibold text-ink">Running long</span>: if a pass runs past its time, your teacher is asked to check in. It is not a disciplinary record.
        </li>
      </ul>
    </Card>
  );
}

function TeacherPermissions() {
  const caps = useCapabilities();
  const items: [string, boolean][] = [
    ["Approve and deny requests", caps.approve],
    ["End passes", caps.endPass],
    ["Extend passes", caps.extend],
    ["Set your class limit", caps.setClassLimit],
    ["See class pass history", caps.viewHistory],
    ["See bathroom occupancy numbers", caps.seeOccupancy],
    ["Add temporary exceptions for your class", caps.manageExceptions],
  ];
  return (
    <Card
      title="What you can do"
      subtitle={caps.substitute ? `Substitute permissions apply while ${caps.substitute} covers this class.` : "Set by administrators in Settings → Permissions."}
      icon={SlidersHorizontal}
      action={
        <Button size="sm" variant="secondary" onClick={() => navigateTo("my-class")}>
          Open My Class
        </Button>
      }
    >
      <ul className="divide-y divide-line text-sm">
        {items.map(([label, ok]) => (
          <li key={label} className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-ink">{label}</span>
            <Badge tone={ok ? "good" : "muted"}>{ok ? "Allowed" : "Not allowed"}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------------------------- View ---------------------------------- */

export function SettingsView() {
  const { state } = useDemo();
  const session = useSession();
  const [cat, setCat] = useState<Category>(() => (backFromProvider() ? "connections" : takeSection<Category>("preferences", "school")));
  const sections = SECTIONS.filter((x) => (session.demo ? !ACCOUNT_SECTIONS.includes(x.value) : x.value !== "demo"));
  const current = sections.find((x) => x.value === cat) ?? sections.find((x) => x.value === "school")!;
  if (state.role !== "admin") {
    return (
      <>
        <PageHeader title="Settings" description={session.demo ? "Your profile and the demo controls." : "Your password, your devices and your profile."} />
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
            {!session.demo && <YourAccount />}
            {session.demo && state.role === "teacher" && <TeacherPermissions />}
            {session.demo && <DemoControls />}
          </div>
          <div className="min-w-0 space-y-6">
            <ProfileCard />
            {!session.demo && state.role === "teacher" && <TeacherPermissions />}
            {state.role === "student" && <StudentPrivacy />}
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <PageHeader title="School settings" description="Everything about how your school runs RealPass. Changes apply to every role at once and are saved in the change history." />
      <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          {(["everyday", "advanced"] as const).map((group) => (
            <div key={group} className="mb-3">
              <div className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-3">{group === "everyday" ? "Everyday" : "Advanced"}</div>
              <ul className="flex gap-2 overflow-x-auto pb-1 scroll-thin lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
                {sections.filter((x) => x.group === group).map((x) => {
                  const active = cat === x.value;
                  return (
                    <li key={x.value} className="shrink-0">
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => setCat(x.value)}
                        className={cx(
                          "flex min-h-11 w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                          active ? "border-brand-600 bg-brand-50 text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
                        )}
                      >
                        <x.icon className={cx("mt-0.5 size-4 shrink-0", active ? "text-brand-700" : "text-ink-3")} aria-hidden />
                        <span>
                          <span className="block whitespace-nowrap text-sm font-semibold">{x.label}</span>
                          <span className="hidden text-xs text-ink-3 lg:block">{x.description}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <section aria-label={current.label} className="min-w-0">
          <h2 className="sr-only">{current.label}</h2>
          {current.value === "account" && <YourAccount />}
          {current.value === "connections" && <Connections />}
          {current.value === "signin" && <SignInRulesCategory />}
          {current.value === "school" && <SchoolInfo />}
          {current.value === "schedules" && (
            <div className="space-y-6">
              <BellSchedules />
              <WeekdayAssignment />
            </div>
          )}
          {current.value === "rules" && <RulesCategory />}
          {current.value === "bathrooms" && (
            <div className="space-y-6">
              <AutoApprovalCard />
              <FacilitiesCategory />
              {HALLWAY_ZONES.length > 0 && <HallwayCamerasCard />}
            </div>
          )}
          {current.value === "permissions" && <PermissionsCategory />}
          {current.value === "privacy" && <PrivacyCategory />}
          {current.value === "demo" && (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
              <DemoControls />
              <ProfileCard />
            </div>
          )}
        </section>
      </div>
    </>
  );
}
