"use client";

import { CircleCheck, KeyRound } from "lucide-react";
import { useState } from "react";
import { AttentionCard } from "@/components/attention";
import { PassCheckDialog } from "@/components/pass-check";
import { Button, EmptyState, PageHeader, Segmented } from "@/components/ui";
import { DOORWAY_SENSORS, HALLWAY_SENSORS, HALLWAY_ZONES } from "@/lib/school";
import type { AlertType, OpsAlert } from "@/lib/types";
import { useDemo, useSession } from "@/state/demo";

const GROUPS: Record<"passes" | "bathrooms" | "ai" | "staff" | "other", AlertType[]> = {
  passes: ["pass-overdue", "pass-unresolved", "return-unconfirmed", "pass-approaching"],
  bathrooms: ["bathroom-activity", "pass-discrepancy", "capacity", "closure", "occupancy-unreliable", "sensor-offline"],
  ai: ["hallway-activity", "movement-pattern", "pass-demand", "area-lingering", "area-crowded"],
  staff: ["staff-report"],
  other: ["feed-paused", "camera-problem"],
};
type Group = "all" | "passes" | "bathrooms" | "ai" | "staff";
type Status = "active" | "resolved";

export function AlertsView() {
  const { state } = useDemo();
  const simulated = useSession().simMode === "simulated";
  const [status, setStatus] = useState<Status>("active");
  const [group, setGroup] = useState<Group>("all");
  const [checking, setChecking] = useState(false);
  const rank = { critical: 0, warning: 1, info: 2 };
  const visible = (a: OpsAlert) => a.scope === "admin" || a.type !== "pass-approaching";
  const list = state.alerts
    .filter(visible)
    .filter((a) => (status === "active" ? a.status !== "resolved" : a.status === "resolved"))
    .filter((a) => group === "all" || GROUPS[group].includes(a.type))
    .sort((a, b) => (status === "resolved" ? b.updatedAt - a.updatedAt : (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || rank[a.severity] - rank[b.severity] || b.createdAt - a.createdAt));
  const activeCount = state.alerts.filter((a) => visible(a) && a.status !== "resolved").length;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Alerts"
        description="Everything that may need a person to look. Each alert says why it appeared and what to do next."
        actions={
          <Button variant="secondary" icon={KeyRound} onClick={() => setChecking(true)}>
            Check a pass code
          </Button>
        }
      />
      {checking && <PassCheckDialog onClose={() => setChecking(false)} />}

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented<Status>
          label="Alert status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "active", label: `Needs action (${activeCount})` },
            { value: "resolved", label: "Resolved" },
          ]}
        />
        <Segmented<Group>
          label="Alert type"
          value={group}
          onChange={setGroup}
          options={[
            { value: "all", label: "All" },
            { value: "passes", label: "Passes" },
            { value: "bathrooms", label: "Bathrooms" },
            { value: "ai", label: "AI activity" },
            { value: "staff", label: "Staff reports" },
          ]}
        />
      </div>

      {list.length ? (
        <div className="space-y-3">
          {list.map((a) => (
            <AttentionCard key={a.id} alert={a} showHistory />
          ))}
        </div>
      ) : (
        <EmptyState icon={CircleCheck} title={status === "active" ? "Nothing needs attention" : "No resolved alerts yet"} body={status === "active" ? "New alerts appear here automatically." : "Resolved alerts keep their notes and history."} />
      )}

      <section aria-label="How alerts work" className="mt-8 rounded-2xl border border-line bg-white p-5 text-[13px] text-ink-2">
        <h2 className="font-semibold text-ink">How RealPass alerts work</h2>
        <ul className="mt-2 space-y-1.5">
          <li>
            <span className="font-medium text-ink">About a student</span> (overdue pass, return not confirmed): only from pass records and teacher confirmations. Elapsed time doesn&apos;t show where a student is or prove misconduct.
          </li>
          <li>
            <span className="font-medium text-ink">About an area</span> (hallway activity, bathroom congestion): only from anonymous counts. They mean a place may need staff attention. They never identify anyone or link to a student&apos;s pass.
          </li>
          <li>
            {simulated ? (
              <>
                <span className="font-medium text-ink">Monitored areas in this demo:</span>{" "}
                {[`the bathroom doors (${DOORWAY_SENSORS.map((c) => c.id).join(", ")}, light beams without a camera)`, ...HALLWAY_SENSORS.map((z) => `${z.name.toLowerCase()} (${z.id})`), ...HALLWAY_ZONES.map((z) => `${z.name.toLowerCase()} (${z.id}, hallway camera)`)].join(", ")}. Everywhere else is not monitored. All readings are simulated.
              </>
            ) : (
              <>
                <span className="font-medium text-ink">Monitored areas:</span> only bathroom entrances with an approved doorway counter that is reporting. Everywhere else is not monitored.
              </>
            )}
          </li>
          <li>RealPass never creates disciplinary actions. Resolving an alert just records what staff found.</li>
        </ul>
      </section>
    </div>
  );
}
