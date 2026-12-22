"use client";

import { KeyRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState } from "@/components/ui";
import type { AccessEvent, AccessEventType } from "@/server/access-log";
import { api } from "@/state/demo";

const LABEL: Record<AccessEventType, string> = {
  "school.created": "School created",
  "invitation.created": "Invited",
  "invitation.revoked": "Invitation withdrawn",
  "member.joined": "Joined",
  "member.added": "Added",
  "member.changed": "Details changed",
  "account.linked": "Sign-in linked",
  "connection.on": "Connected",
  "connection.changed": "Connection changed",
  "connection.off": "Disconnected",
  "member.removed": "Removed",
  "device.created": "Device added",
  "device.revoked": "Device turned off",
  "device.key": "Device key changed",
  "device.mode": "Device mode changed",
  "device.connected": "Gateway connected",
  "cameras.found": "New cameras found",
  "cameras.confirmed": "Camera view checked",
  "cameras.changed": "Camera use changed",
  "sign-in.succeeded": "Signed in",
  "sign-in.failed": "Failed sign-in",
  "sign-in.blocked": "Sign-in blocked",
  "sign-out": "Signed out",
  "password.changed": "Password changed",
  "password.reset-link": "Reset link made",
  "password.reset": "Password reset",
  "two-step.on": "Two-step turned on",
  "two-step.off": "Two-step turned off",
  "two-step.recovery-used": "Recovery code used",
  "sessions.ended": "Signed out remotely",
  "records.exported": "Records exported",
  "records.erased": "Records erased",
};
const TONE: Partial<Record<AccessEventType, "warn" | "crit" | "good">> = { "sign-in.failed": "warn", "sign-in.blocked": "crit", "member.removed": "warn", "device.revoked": "warn", "cameras.changed": "warn", "password.reset-link": "warn", "two-step.off": "warn", "records.exported": "warn", "records.erased": "crit", "two-step.recovery-used": "warn", "two-step.on": "good", "member.joined": "good" };

const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Real schools: who was invited, joined or removed, device keys, and sign-ins. Loaded from the server, newest first. */
export function AccessLog() {
  const [events, setEvents] = useState<AccessEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (before?: number) => {
    try {
      const r = await api<{ events: AccessEvent[]; more: boolean }>(`/api/access-log${before ? `?before=${before}` : ""}`);
      if (!r.ok) return setError(r.data.error ?? "Couldn't load this list.");
      setEvents((old) => (before ? [...(old ?? []), ...r.data.events] : r.data.events));
      setMore(r.data.more);
      setError(null);
    } catch {
      setError("Couldn't reach the RealPass server.");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);

  return (
    <Card title="People, devices and sign-ins" subtitle="Who can get in, and who tried. Only this school's administrators can see it." icon={KeyRound}>
      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
          {error}
        </p>
      )}
      {!events ? (
        !error && <p className="text-sm text-ink-3">Loading…</p>
      ) : events.length === 0 ? (
        <EmptyState icon={KeyRound} title="Nothing recorded yet" />
      ) : (
        <div className="scroll-thin overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[820px] border-collapse text-[13px]">
            <thead className="bg-canvas text-left text-xs text-ink-2">
              <tr>
                {["Time", "What happened", "Who or what", "Done by", "Details", "Network"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-t border-line align-top">
                  <td className="tabular whitespace-nowrap px-3 py-2.5 text-ink-2">{when(e.at)}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={TONE[e.type] ?? "neutral"}>{LABEL[e.type] ?? e.type}</Badge>
                  </td>
                  <td className="px-3 py-2.5 text-ink">{e.target}</td>
                  <td className="px-3 py-2.5 text-ink-2">{e.actor}</td>
                  <td className="max-w-[320px] px-3 py-2.5 text-ink-2">{e.detail ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">{e.network ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && events && (
        <div className="mt-3 text-center">
          <Button variant="secondary" size="sm" onClick={() => load(events[events.length - 1].id)}>
            Show older
          </Button>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-3">Passwords and full network addresses are never kept. A few failed sign-ins are normal; many for one person may mean someone is guessing.</p>
    </Card>
  );
}
