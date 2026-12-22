"use client";

import { Copy, Download, FileClock, KeyRound, Lock, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { AccessLog } from "@/components/access-log";
import { PlaceOptions } from "@/components/destination";
import { Select, Tabs, TextInput, useToast } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { copyText, downloadCsv, toCsv } from "@/lib/csv";
import { formatClock, formatShortDay, isSameDay } from "@/lib/format";
import { getDestination } from "@/lib/school";
import type { AuditAction } from "@/lib/types";
import { useDemo, useNow, useSession } from "@/state/demo";

export const AUDIT_LABEL: Record<AuditAction, string> = {
  "pass.approved": "Pass approved",
  "pass.denied": "Pass denied",
  "pass.override": "Override",
  "pass.ended": "Pass ended manually",
  "pass.extended": "Time extended",
  "pass.info-requested": "More information requested",
  "pass.return-confirmed": "Return confirmed",
  "escalation.hold": "Follow-up alerts paused",
  "policy.changed": "Policy changed",
  "destination.status": "Closure / availability",
  "destination.updated": "Destination settings",
  "occupancy.corrected": "Occupancy corrected",
  "coverage.changed": "Coverage changed",
  "schedule.changed": "Bell schedule changed",
  "settings.changed": "Configuration changed",
  "permissions.changed": "Permissions changed",
  "announcement.published": "Announcement published",
  "announcement.withdrawn": "Announcement withdrawn",
  "exception.created": "Individual override created",
  "exception.revoked": "Individual override revoked",
  "alert.updated": "Alert updated",
  "secure.started": "Emergency Secure Mode started",
  "secure.ended": "Emergency Secure Mode ended",
  "area.checked": "Area checked in person: no one there",
  "area.someone": "Area checked in person: someone there",
  "building.changed": "Building layout changed",
};

const ACTION_GROUPS: { label: string; actions: AuditAction[] }[] = [
  { label: "Approvals & denials", actions: ["pass.approved", "pass.denied", "pass.info-requested"] },
  { label: "Overrides & manual actions", actions: ["pass.override", "pass.ended", "pass.extended", "pass.return-confirmed", "escalation.hold"] },
  { label: "Policies & configuration", actions: ["policy.changed", "destination.updated", "schedule.changed", "settings.changed", "permissions.changed", "exception.created", "exception.revoked", "building.changed"] },
  { label: "Closures & occupancy", actions: ["destination.status", "occupancy.corrected"] },
  { label: "Emergency Secure Mode", actions: ["secure.started", "secure.ended", "area.checked", "area.someone"] },
  { label: "Coverage, alerts & announcements", actions: ["coverage.changed", "alert.updated", "announcement.published", "announcement.withdrawn"] },
];

type DateFilter = "today" | "7d" | "all" | "date";

function dateInput(ms: number) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function AuditLogView() {
  const session = useSession();
  // Demo schools have four fixed accounts and no sign-ins to record.
  const real = session.mode === "server" && !session.demo;
  const [tab, setTab] = useState<"changes" | "access">("changes");
  const { state } = useDemo();
  const now = useNow();
  const toast = useToast();
  const [date, setDate] = useState<DateFilter>("all");
  const [day, setDay] = useState(dateInput(now));
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [dest, setDest] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(60);

  const actors = useMemo(() => [...new Set(state.audit.map((e) => e.actor))].sort(), [state.audit]);
  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return state.audit.filter((e) => {
      if (date === "today" && !isSameDay(e.at, now)) return false;
      if (date === "7d" && e.at < now - 7 * 86_400_000) return false;
      if (date === "date" && dateInput(e.at) !== day) return false;
      if (actor && e.actor !== actor) return false;
      if (action) {
        const group = ACTION_GROUPS.find((g) => g.label === action);
        if (group ? !group.actions.includes(e.action) : e.action !== action) return false;
      }
      if (dest && e.destinationId !== dest) return false;
      if (query && !`${e.target} ${e.reason ?? ""} ${e.prev ?? ""} ${e.next ?? ""} ${e.actor}`.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [state.audit, date, day, actor, action, dest, q, now]);

  const csv = () =>
    toCsv(
      ["Timestamp", "Actor", "Role", "Account ID", "Action", "Affected record", "Destination", "Previous value", "New value", "Reason"],
      rows.map((e) => [new Date(e.at).toISOString(), e.actor, e.actorRole, e.actorId ?? "", AUDIT_LABEL[e.action], e.target, e.destinationId ? getDestination(e.destinationId).name : "", e.prev ?? "", e.next ?? "", e.reason ?? ""]),
    );

  return (
    <>
      <PageHeader
        title="Change history"
        description="Every approval, denial, override, manual pass end, policy change, closure, occupancy correction, coverage change and configuration change."
        actions={
          tab === "changes" && (
          <>
            <Button variant="secondary" icon={Copy} onClick={async () => toast((await copyText(csv())) ? `Copied ${rows.length} entries as CSV` : "Clipboard unavailable", "info")}>
              Copy CSV
            </Button>
            <Button variant="secondary" icon={Download} onClick={() => toast(downloadCsv("realpass-audit-log.csv", csv()) ? "Downloaded realpass-audit-log.csv" : "Download blocked here. Use Copy CSV.", "info")}>
              Download CSV
            </Button>
          </>
          )
        }
      />
      {real && (
        <Tabs
          label="History"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "changes", label: "Passes and settings", icon: FileClock },
            { value: "access", label: "People and sign-ins", icon: KeyRound },
          ]}
        />
      )}
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-3 text-[13px] text-ink-2">
        <Lock className="size-4 shrink-0 text-ink-3" aria-hidden />
        Entries are append-only: they cannot be edited or deleted from any role. Retention: {state.settings.privacy.auditRetentionYears} years.
      </div>
      {tab === "access" ? <AccessLog /> : (
      <Card bodyClassName="pt-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="relative lg:col-span-1">
            <span className="sr-only">Search the change history</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search records" className="pl-9" />
          </label>
          <div className="flex gap-2">
            <Select value={date} onChange={(e) => setDate(e.target.value as DateFilter)} aria-label="Date">
              <option value="all">All dates</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 days</option>
              <option value="date">Specific date…</option>
            </Select>
            {date === "date" && <TextInput type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Specific date" />}
          </div>
          <Select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="User">
            <option value="">All users</option>
            {actors.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </Select>
          <Select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
            <option value="">All actions</option>
            {ACTION_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                <option value={g.label}>All {g.label.toLowerCase()}</option>
                {g.actions.map((a) => (
                  <option key={a} value={a}>
                    {AUDIT_LABEL[a]}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
          <Select value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Destination">
            <option value="">All destinations</option>
            <PlaceOptions />
          </Select>
        </div>
        <p className="mt-3 text-xs text-ink-3">
          {rows.length} of {state.audit.length} entries
        </p>
        {rows.length ? (
          <div className="scroll-thin mt-3 overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[1000px] border-collapse text-[13px]">
              <thead className="bg-canvas text-left text-xs text-ink-2">
                <tr>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Timestamp</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Actor</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Action</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Affected record</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Previous → new</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((e) => (
                  <tr key={e.id} className="border-t border-line align-top">
                    <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">
                      {isSameDay(e.at, now) ? "Today" : formatShortDay(e.at)}
                      <div className="text-ink">{formatClock(e.at, true)}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-ink">{e.actor}</div>
                      <div className="text-xs text-ink-3">{e.actorRole}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={e.action === "pass.override" || e.action === "pass.ended" ? "warn" : e.action.startsWith("policy") || e.action.startsWith("destination") || e.action.endsWith("changed") ? "brand" : "neutral"}>{AUDIT_LABEL[e.action]}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-ink">{e.target}</td>
                    <td className="px-3 py-2.5 text-ink-2">{e.prev || e.next ? `${e.prev ?? "—"} → ${e.next ?? "—"}` : "—"}</td>
                    <td className="max-w-[280px] px-3 py-2.5 text-ink-2">{e.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-3">
            <EmptyState icon={FileClock} title="No entries match these filters" />
          </div>
        )}
        {rows.length > limit && (
          <div className="mt-3 text-center">
            <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + 60)}>
              Show more ({rows.length - limit} remaining)
            </Button>
          </div>
        )}
      </Card>
      )}
    </>
  );
}
