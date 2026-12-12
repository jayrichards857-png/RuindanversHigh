"use client";

import { CircleCheck, Clock3, History, RotateCcw, ShieldAlert, UserPlus } from "lucide-react";
import { useState } from "react";
import { useInspector } from "@/components/inspector";
import { Select, useConfirm, useToast } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, StatTile, cx, type Tone } from "@/components/ui";
import { formatClock, formatRelative } from "@/lib/format";
import { ADMIN_STAFF, getDestination } from "@/lib/school";
import type { AlertType, OpsAlert } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";

const TYPE_LABEL: Record<AlertType, string> = {
  capacity: "Capacity",
  closure: "Closure",
  "pass-approaching": "Approaching limit",
  "pass-overdue": "Overdue pass",
  "pass-unresolved": "Unresolved pass",
  "return-unconfirmed": "Return awaiting confirmation",
  "occupancy-unreliable": "Estimate reliability",
  "feed-paused": "Simulated feed",
};
const TYPE_GROUP: Record<string, AlertType[]> = {
  passes: ["pass-overdue", "pass-unresolved", "return-unconfirmed", "pass-approaching"],
  facilities: ["capacity", "closure"],
  system: ["occupancy-unreliable", "feed-paused"],
};
const SEV_TONE: Record<OpsAlert["severity"], Tone> = { critical: "crit", warning: "warn", info: "brand" };
const STATUS_TONE: Record<OpsAlert["status"], Tone> = { open: "crit", acknowledged: "warn", resolved: "good" };

type StatusFilter = "active" | "open" | "acknowledged" | "resolved" | "all";
type GroupFilter = "all" | "passes" | "facilities" | "system";

export function AlertsView() {
  const { state } = useDemo();
  const now = useNow();
  const [status, setStatus] = useState<StatusFilter>("active");
  const [group, setGroup] = useState<GroupFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const list = state.alerts
    .filter((a) => (status === "all" ? true : status === "active" ? a.status !== "resolved" : a.status === status))
    .filter((a) => group === "all" || TYPE_GROUP[group].includes(a.type))
    .sort((a, b) => (a.status === "resolved" ? 1 : 0) - (b.status === "resolved" ? 1 : 0) || (a.severity === "critical" ? -1 : 0) - (b.severity === "critical" ? -1 : 0) || b.updatedAt - a.updatedAt);
  const current = state.alerts.find((a) => a.id === selected) ?? list[0];
  const open = state.alerts.filter((a) => a.status === "open").length;
  const ack = state.alerts.filter((a) => a.status === "acknowledged").length;
  const resolvedToday = state.alerts.filter((a) => a.status === "resolved").length;

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Operational alerts from pass escalation, closures, capacity and the simulated sensors. Assign, acknowledge and resolve them with a note; every step is kept in the alert history and the audit log."
      />
      <div className="mb-6 rounded-2xl border border-line bg-white p-4 text-[13px] text-ink-2">
        <span className="font-semibold text-ink">Alerts are prompts, not findings.</span> An overdue or unresolved pass means the timer ran long. It does not establish where a student is,
        and PassSmart never turns an alert into a disciplinary record.
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatTile label="Open" value={open} icon={ShieldAlert} tone="crit" emphasis={open > 0} sub="Not yet acknowledged" />
        <StatTile label="Acknowledged" value={ack} icon={Clock3} tone="warn" sub="Someone is on it" />
        <StatTile label="Resolved" value={resolvedToday} icon={CircleCheck} tone="good" sub="With a resolution note" />
      </div>
      <div className="mb-4 flex flex-wrap gap-3">
        <Segmented<StatusFilter>
          label="Alert status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "active", label: "Open & acknowledged" },
            { value: "open", label: "Open" },
            { value: "acknowledged", label: "Acknowledged" },
            { value: "resolved", label: "Resolved" },
            { value: "all", label: "All" },
          ]}
        />
        <Segmented<GroupFilter>
          label="Alert type"
          value={group}
          onChange={setGroup}
          options={[
            { value: "all", label: "All types" },
            { value: "passes", label: "Passes" },
            { value: "facilities", label: "Closures & capacity" },
            { value: "system", label: "System" },
          ]}
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card bodyClassName="p-2" title={`${list.length} ${list.length === 1 ? "alert" : "alerts"}`}>
          {list.length ? (
            <ul className="space-y-1">
              {list.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(a.id)}
                    aria-current={current?.id === a.id}
                    className={cx("flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left", current?.id === a.id ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-canvas")}
                  >
                    <ShieldAlert className={cx("mt-0.5 size-4 shrink-0", a.severity === "critical" ? "text-crit-ink" : a.severity === "warning" ? "text-warn-ink" : "text-brand-600")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{a.title}</span>
                      <span className="block text-xs text-ink-3">
                        {TYPE_LABEL[a.type]} · {a.scope === "class" ? "Class level" : "Administrators"} · {formatRelative(a.updatedAt, now)}
                      </span>
                    </span>
                    <Badge tone={STATUS_TONE[a.status]}>{a.status[0].toUpperCase() + a.status.slice(1)}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-3">
              <EmptyState icon={CircleCheck} title="No alerts match" body="Try another status or type." />
            </div>
          )}
        </Card>
        <div className="min-w-0">{current ? <AlertDetail alert={current} /> : null}</div>
      </div>
    </>
  );
}

function AlertDetail({ alert }: { alert: OpsAlert }) {
  const { actions } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const confirm = useConfirm();
  const toast = useToast();
  const [assignee, setAssignee] = useState(alert.assignee ?? ADMIN_STAFF[0].name);

  return (
    <Card
      title={alert.title}
      subtitle={`${TYPE_LABEL[alert.type]} · raised ${formatClock(alert.createdAt)} · updated ${formatRelative(alert.updatedAt, now)}`}
      action={<Badge tone={SEV_TONE[alert.severity]}>{alert.severity === "critical" ? "High priority" : alert.severity === "warning" ? "Medium" : "Low"}</Badge>}
    >
      <p className="text-sm text-ink-2">{alert.detail}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Badge tone={STATUS_TONE[alert.status]}>{alert.status[0].toUpperCase() + alert.status.slice(1)}</Badge>
        {alert.assignee && <Badge tone="muted">Assigned to {alert.assignee}</Badge>}
        {alert.destinationId && <Badge tone="muted">{getDestination(alert.destinationId).name}</Badge>}
      </div>
      {alert.resolutionNote && <p className="mt-3 rounded-xl bg-good-bg/60 px-3 py-2 text-sm text-ink">Resolution: {alert.resolutionNote}</p>}

      <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-line pt-4">
        {alert.status === "open" && (
          <Button
            size="sm"
            variant="secondary"
            icon={CircleCheck}
            onClick={() => {
              actions.alertAction(alert.id, "acknowledge");
              toast("Alert acknowledged");
            }}
          >
            Acknowledge
          </Button>
        )}
        {alert.status !== "resolved" && (
          <>
            <div className="flex items-center gap-2">
              <Select value={assignee} onChange={(e) => setAssignee(e.target.value)} className="h-8 w-auto text-[13px]" aria-label="Assign to">
                {ADMIN_STAFF.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} · {s.role}
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                variant="secondary"
                icon={UserPlus}
                onClick={() => {
                  actions.alertAction(alert.id, "assign", { assignee });
                  toast(`Assigned to ${assignee}`);
                }}
              >
                Assign
              </Button>
            </div>
            <Button
              size="sm"
              variant="success"
              onClick={async () => {
                const r = await confirm({
                  title: "Resolve alert",
                  body: "Record what happened. This note is kept with the alert and in the audit log.",
                  confirmLabel: "Resolve",
                  tone: "success",
                  reason: { label: "Resolution note", required: true, suggestions: ["Checked with the teacher", "Student was with the nurse", "Closure no longer needed", "Count corrected after walkthrough"] },
                });
                if (r.ok) {
                  actions.alertAction(alert.id, "resolve", { note: r.reason });
                  toast("Alert resolved");
                }
              }}
            >
              Resolve…
            </Button>
          </>
        )}
        {alert.status === "resolved" && (
          <Button
            size="sm"
            variant="secondary"
            icon={RotateCcw}
            onClick={() => {
              actions.alertAction(alert.id, "reopen");
              toast("Alert reopened", "info");
            }}
          >
            Reopen
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            const r = await confirm({ title: "Add a note", confirmLabel: "Add note", reason: { label: "Note", required: true } });
            if (r.ok) actions.alertAction(alert.id, "note", { note: r.reason });
          }}
        >
          Add note
        </Button>
        {alert.passId && (
          <Button size="sm" variant="ghost" onClick={() => inspector.open({ kind: "pass", id: alert.passId! })}>
            View pass
          </Button>
        )}
      </div>

      <div className="mt-6">
        <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-3">
          <History className="size-3.5" aria-hidden /> History
        </h3>
        <ol className="relative space-y-3 border-l border-line pl-4">
          {alert.history.map((h, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-white bg-navy-600" aria-hidden />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{h.action}</span>
                <span className="tabular text-xs text-ink-3">{formatClock(h.at, true)}</span>
              </div>
              <p className="text-[13px] text-ink-2">
                {h.by}
                {h.note ? ` · ${h.note}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
