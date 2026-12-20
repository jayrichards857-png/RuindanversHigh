"use client";

import { Activity, Bell, ClipboardCheck, DoorClosed, DoorOpen, Settings2 } from "lucide-react";
import { useState } from "react";
import { Field, Modal, TextInput, useToast } from "@/components/overlay";
import { Button, NumberStepper, Segmented, Toggle } from "@/components/ui";
import { getDestination } from "@/lib/school";
import type { DestinationStatus, FacilityId } from "@/lib/types";
import { useDemo, useFacilities } from "@/state/demo";
import { openSection } from "@/state/prefill";
import { navigateTo } from "@/state/router";

type Open = "available" | "closed" | "unavailable";

/**
 * Everything an administrator usually changes about one bathroom, in one place:
 * open or closed, how many people fit, pass time and pass limits, and whether
 * requests are approved automatically. Saves through the same audited actions
 * as Building, Policies and Settings.
 */
export function BathroomControls({ id, onClose, onCorrect }: { id: FacilityId; onClose: () => void; onCorrect: () => void }) {
  const { state, actions } = useDemo();
  const toast = useToast();
  const f = useFacilities()[id];
  const dest = getDestination(id);
  const pol = state.settings.policies[id];
  const autoGlobal = state.settings.autoApproval.enabled;
  const base = {
    status: (pol.status === "available" ? "available" : pol.status === "closed" ? "closed" : "unavailable") as Open,
    statusReason: pol.statusReason ?? "",
    capacity: state.settings.facilityCapacity[id],
    timeLimitMin: pol.timeLimitMin,
    maxConcurrent: pol.maxConcurrent,
    auto: pol.approval === "auto",
  };
  const [d, setD] = useState(base);
  const [reason, setReason] = useState("");
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const closing = d.status !== "available";
  const needsStatusReason = closing && d.status !== base.status && !d.statusReason.trim();
  const error = needsStatusReason ? "Say why the bathroom is closed. Students see this reason." : !reason.trim() && dirty ? "Add a short reason for the change history." : null;

  const save = () => {
    if (error) return;
    const why = reason.trim();
    const patch: Parameters<typeof actions.updatePolicy>[1] = {};
    if (d.status !== base.status || (closing && d.statusReason !== base.statusReason)) {
      patch.status = d.status as DestinationStatus;
      patch.statusReason = closing ? d.statusReason.trim() : undefined;
    }
    if (d.timeLimitMin !== base.timeLimitMin) patch.timeLimitMin = d.timeLimitMin;
    if (d.maxConcurrent !== base.maxConcurrent) patch.maxConcurrent = d.maxConcurrent;
    if (d.auto !== base.auto) patch.approval = d.auto ? "auto" : "teacher";
    if (Object.keys(patch).length) actions.updatePolicy(id, patch, why);
    if (d.capacity !== base.capacity) {
      actions.updateSettings(
        { facilityCapacity: { ...state.settings.facilityCapacity, [id]: d.capacity } },
        { action: "settings.changed", target: `${dest.name} capacity`, prev: `${base.capacity} people`, next: `${d.capacity} people`, reason: why },
      );
    }
    toast(`${dest.name} updated. Saved in the change history.`, "good");
    onClose();
  };

  const go = (view: Parameters<typeof navigateTo>[0], section?: string) => {
    if (section) openSection(view, section);
    onClose();
    navigateTo(view);
  };

  return (
    <Modal
      title={dest.name}
      description={`About ${f.occupancy} of ${f.capacity} inside right now (simulated estimate). Changes apply to every role immediately.`}
      onClose={onClose}
    >
      <div className="space-y-5">
        <div>
          <div className="mb-1.5 text-sm font-semibold text-ink">Open or closed</div>
          <Segmented
            label="Open or closed"
            value={d.status}
            onChange={(v) => setD({ ...d, status: v })}
            options={[
              { value: "available", label: "Open", icon: DoorOpen },
              { value: "unavailable", label: "Temporarily closed" },
              { value: "closed", label: "Closed", icon: DoorClosed },
            ]}
          />
        </div>
        {closing && (
          <Field label="Reason students will see" hint="For example: Being cleaned, back at 11:00.">
            <TextInput value={d.statusReason} onChange={(e) => setD({ ...d, statusReason: e.target.value })} maxLength={80} />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink">People inside at most</div>
            <NumberStepper label="People inside at most" value={d.capacity} min={1} max={16} onChange={(v) => setD({ ...d, capacity: v })} />
          </div>
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink">Pass time limit</div>
            <NumberStepper label="Pass time limit" value={d.timeLimitMin} min={1} max={30} suffix="min" onChange={(v) => setD({ ...d, timeLimitMin: v })} />
          </div>
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink">Passes at once</div>
            <NumberStepper label="Passes at once" value={d.maxConcurrent} min={1} max={10} onChange={(v) => setD({ ...d, maxConcurrent: v })} />
          </div>
        </div>
        <div className="rounded-xl border border-line px-4">
          <Toggle
            checked={d.auto}
            onChange={(v) => setD({ ...d, auto: v })}
            label="Approve automatically when there is room"
            description={
              autoGlobal
                ? "Off means a teacher decides every request for this bathroom."
                : "Automatic approval is turned off school-wide in Settings → Bathrooms, so a teacher decides every request."
            }
          />
        </div>
        <p className="text-xs text-ink-3">Grade rules can add extra minutes on top of the pass time limit. Check “Which rule applies?” in Policies to see the total for a student.</p>
        {dirty && (
          <Field label="Reason for the change" hint="Required. Saved in the change history.">
            <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Admin team decision" />
          </Field>
        )}
        {error && dirty && (
          <p className="text-[13px] text-crit-ink" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!dirty || !!error}>
            Save changes
          </Button>
        </div>
        <div className="border-t border-line pt-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">More for this bathroom</div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={ClipboardCheck} onClick={onCorrect}>
              Correct occupancy
            </Button>
            <Button size="sm" variant="secondary" icon={Bell} onClick={() => go("alerts")}>
              Alerts
            </Button>
            <Button size="sm" variant="secondary" icon={Activity} onClick={() => go("analytics")}>
              Activity reports
            </Button>
            <Button size="sm" variant="secondary" icon={Settings2} onClick={() => go("preferences", "bathrooms")}>
              Automatic approval settings
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
