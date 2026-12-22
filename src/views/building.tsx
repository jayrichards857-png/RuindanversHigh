"use client";

import { Ban, Building2, CircleCheck, DoorOpen, LayoutPanelTop, Pencil, School } from "lucide-react";
import { Fragment, useState } from "react";
import { BuildingLayout } from "@/components/building-layout";
import { GroupRow } from "@/components/destination";
import { useInspector } from "@/components/inspector";
import { Field, Modal, Select, Tabs, TextInput, useToast } from "@/components/overlay";
import { DestinationIcon } from "@/components/passes";
import { Badge, Button, Card, FloorDot, LevelBadge, PageHeader, cx, type Tone } from "@/components/ui";
import { sortFloors } from "@/lib/building";
import { formatClock } from "@/lib/format";
import { classLimitFor, operationalStatus } from "@/lib/policy";
import { BUILDINGS, DESTINATIONS, FLOORS, FLOOR_LABEL, GENDER_LABEL, KIND_LABEL, currentTeachers, getDestination, placeGroups } from "@/lib/school";
import type { DestinationPolicy } from "@/lib/types";
import { takeSection } from "@/state/prefill";
import { useDemo, useFacilities, useNow } from "@/state/demo";

type Tab = "floors" | "destinations" | "classrooms" | "layout";
const STATUS_LABEL: Record<DestinationPolicy["status"], string> = { available: "Available", unavailable: "Temporarily unavailable", closed: "Closed" };
const STATUS_TONE: Record<DestinationPolicy["status"], Tone> = { available: "good", unavailable: "warn", closed: "crit" };

export function useDestinationStatus(id: string): { label: string; tone: Tone } {
  const { state } = useDemo();
  const p = state.settings.policies[id];
  if (!p.enabled) return { label: "Not offered", tone: "muted" };
  if (p.status !== "available") return { label: STATUS_LABEL[p.status], tone: STATUS_TONE[p.status] };
  const n = state.passes.filter((x) => x.status === "active" && x.destinationId === id).length;
  if (n >= p.maxConcurrent) return { label: "At capacity", tone: "crit" };
  return { label: "Available", tone: "good" };
}

function StatusBadge({ id }: { id: string }) {
  const s = useDestinationStatus(id);
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function BuildingView() {
  const [tab, setTab] = useState<Tab>(() => takeSection<Tab>("building", "floors"));
  const [editing, setEditing] = useState<string | null>(null);
  const [statusFor, setStatusFor] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Building" description="Floors, bathrooms, shared areas, destinations and classrooms. Edit limits, approval rules and availability; every change applies to all roles at once and is recorded in the change history." />
      <Tabs<Tab>
        label="Building sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "floors", label: "Floors", icon: Building2 },
          { value: "destinations", label: "Destinations", icon: DoorOpen, count: DESTINATIONS.length },
          { value: "classrooms", label: "Classrooms", icon: School, count: currentTeachers().length },
          { value: "layout", label: "Building layout", icon: LayoutPanelTop },
        ]}
      />
      {tab === "floors" && <FloorsTab onStatus={setStatusFor} />}
      {tab === "destinations" && <DestinationsTab onEdit={setEditing} onStatus={setStatusFor} />}
      {tab === "classrooms" && <ClassroomsTab />}
      {tab === "layout" && <BuildingLayout />}
      {editing && <EditDestination id={editing} onClose={() => setEditing(null)} />}
      {statusFor && <StatusDialog id={statusFor} onClose={() => setStatusFor(null)} />}
    </>
  );
}

function FloorsTab({ onStatus }: { onStatus: (id: string) => void }) {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const inspector = useInspector();
  return (
    <div className="grid gap-6 xl:grid-cols-3">
      {sortFloors(FLOORS, BUILDINGS).map(({ number: floor }) => {
        const dests = DESTINATIONS.filter((d) => d.floor === floor);
        const rooms = currentTeachers().filter((t) => t.floor === floor);
        const toFloor = state.passes.filter((p) => p.status === "active" && getDestination(p.destinationId).floor === floor);
        const fromFloor = state.passes.filter((p) => p.status === "active" && rooms.some((t) => t.id === p.teacherId));
        const late = toFloor.filter((p) => {
          const s = operationalStatus(p, now, state.settings);
          return s === "overdue" || s === "unresolved";
        }).length;
        const baths = dests.flatMap((d) => (d.facilityId ? [{ d, f: facilities[d.facilityId] }] : []));
        const fullest = baths.map((x) => x.f).sort((a, b) => b.utilization - a.utilization)[0];
        return (
          <Card key={floor} title={FLOOR_LABEL[floor]} icon={Building2} action={fullest && <LevelBadge level={fullest.level} />}>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-canvas p-2">
                <dt className="text-[11px] text-ink-3">Passes to floor</dt>
                <dd className="tabular text-xl font-bold text-ink">{toFloor.length}</dd>
              </div>
              <div className="rounded-xl bg-canvas p-2">
                <dt className="text-[11px] text-ink-3">Out from floor</dt>
                <dd className="tabular text-xl font-bold text-ink">{fromFloor.length}</dd>
              </div>
              <div className="rounded-xl bg-canvas p-2">
                <dt className="text-[11px] text-ink-3">Overdue</dt>
                <dd className={cx("tabular text-xl font-bold", late ? "text-crit-ink" : "text-ink")}>{late}</dd>
              </div>
            </dl>
            {baths.length > 0 && (
              <dl className="mt-3 space-y-0.5 text-xs text-ink-3">
                {baths.map(({ d, f }) => (
                  <div key={d.id} className="flex flex-wrap gap-x-1">
                    <dt className="font-semibold text-ink-2">{GENDER_LABEL[d.gender ?? "neutral"]} bathroom estimate:</dt>
                    <dd className="tabular">
                      {f.occupancy} of {f.capacity} ({Math.round(f.utilization)}%) · confidence {f.confidence.level}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-ink-3">Destinations</h3>
            <ul className="space-y-2">
              {dests.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2.5">
                  <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-ink hover:underline" onClick={() => inspector.open({ kind: "destination", id: d.id })}>
                    {d.name}
                  </button>
                  <StatusBadge id={d.id} />
                  <Button size="sm" variant="ghost" onClick={() => onStatus(d.id)}>
                    Status
                  </Button>
                </li>
              ))}
            </ul>
            <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-ink-3">Classrooms ({rooms.length})</h3>
            <div className="flex flex-wrap gap-1.5">
              {rooms.map((t) => (
                <button key={t.id} type="button" onClick={() => inspector.open({ kind: "teacher", id: t.id })} className="rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink-2 hover:border-brand-300">
                  {t.room} · {t.displayName}
                </button>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function DestinationsTab({ onEdit, onStatus }: { onEdit: (id: string) => void; onStatus: (id: string) => void }) {
  const { state } = useDemo();
  return (
    <Card bodyClassName="p-0" className="overflow-hidden">
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse text-sm">
          <thead className="bg-canvas text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Destination</th>
              <th scope="col" className="px-4 py-3 font-semibold">Status</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Time limit</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Simultaneous</th>
              <th scope="col" className="px-4 py-3 font-semibold">Approval</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {placeGroups().map((g) => (
              <Fragment key={g.key}>
                <GroupRow label={g.label} colSpan={6} />
                {g.places.map((d) => {
                  const p = state.settings.policies[d.id];
                  const n = state.passes.filter((x) => x.status === "active" && x.destinationId === d.id).length;
                  return (
                    <tr key={d.id} className={cx("border-t border-line", !p.enabled && "bg-canvas/60")}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <FloorDot floor={d.floor} />
                          <div>
                            <div className="font-semibold text-ink">{d.name}</div>
                            <div className="text-xs text-ink-3">
                              {KIND_LABEL[d.kind]} · {d.location}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge id={d.id} />
                        {p.statusReason && <div className="mt-1 max-w-[220px] text-xs text-ink-3">{p.statusReason}</div>}
                        {p.statusUntil && <div className="text-xs text-ink-3">Reopens {formatClock(p.statusUntil)}</div>}
                      </td>
                      <td className="tabular px-4 py-3 text-right text-ink">{p.timeLimitMin} min</td>
                      <td className="tabular px-4 py-3 text-right text-ink">
                        {n} / {p.maxConcurrent}
                      </td>
                      <td className="px-4 py-3 text-ink-2">{p.approval === "auto" ? "Automatic" : "Teacher"}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <Button size="sm" variant="secondary" icon={Pencil} onClick={() => onEdit(d.id)}>
                            Edit
                          </Button>
                          <Button size="sm" variant={p.status === "available" ? "secondary" : "success"} icon={p.status === "available" ? Ban : CircleCheck} onClick={() => onStatus(d.id)}>
                            {p.status === "available" ? "Close…" : "Change status"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-3 text-xs text-ink-3">
        “At capacity” appears automatically when simultaneous passes reach the limit. Closed and unavailable destinations cannot be requested, even urgently: students are directed elsewhere.
      </p>
    </Card>
  );
}

function ClassroomsTab() {
  const { state } = useDemo();
  const inspector = useInspector();
  return (
    <Card bodyClassName="p-0" className="overflow-hidden">
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead className="bg-canvas text-left text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Room</th>
              <th scope="col" className="px-4 py-3 font-semibold">Class</th>
              <th scope="col" className="px-4 py-3 font-semibold">Supervision</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Class limit</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Out now</th>
            </tr>
          </thead>
          <tbody>
            {currentTeachers().map((t) => {
              const c = state.coverage.find((x) => x.teacherId === t.id);
              const out = state.passes.filter((p) => p.status === "active" && p.teacherId === t.id).length;
              return (
                <tr key={t.id} className="border-t border-line">
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 font-semibold text-ink">
                      <FloorDot floor={t.floor} />
                      {t.room}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button type="button" className="text-ink hover:underline" onClick={() => inspector.open({ kind: "teacher", id: t.id })}>
                      {t.subject} · {t.displayName}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-ink-2">{c ? <Badge tone="brand">{c.substitute} (substitute)</Badge> : "Regular teacher"}</td>
                  <td className="tabular px-4 py-3 text-right text-ink">{classLimitFor(state.settings, t.id)}</td>
                  <td className="tabular px-4 py-3 text-right text-ink">{out}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function EditDestination({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, actions } = useDemo();
  const toast = useToast();
  const d = getDestination(id);
  const p = state.settings.policies[id];
  const [name, setName] = useState(p.name ?? d.name);
  const [location, setLocation] = useState(p.location ?? d.location);
  const [limit, setLimit] = useState(p.timeLimitMin);
  const [max, setMax] = useState(p.maxConcurrent);
  const [approval, setApproval] = useState(p.approval);
  const [enabled, setEnabled] = useState(p.enabled);
  const [reason, setReason] = useState("");
  const valid = name.trim().length >= 2 && limit >= 1 && limit <= 60 && max >= 1 && max <= 40;

  const save = () => {
    if (!valid) return;
    actions.updatePolicy(id, { name: name.trim() === d.name && !p.name ? undefined : name.trim(), ...(location.trim() && location.trim() !== d.location && { location: location.trim() }), timeLimitMin: limit, maxConcurrent: max, approval, enabled }, reason.trim() || undefined);
    toast(`${name.trim()} updated`);
    onClose();
  };

  return (
    <Modal title={`Edit ${d.name}`} description={`${KIND_LABEL[d.kind]} · ${d.location}`} onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Display name" className="sm:col-span-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} />
        </Field>
        <Field label="Where it is" className="sm:col-span-2" hint="Shown on the pass and when students choose a place.">
          <TextInput value={location} onChange={(e) => setLocation(e.target.value.slice(0, 80))} />
        </Field>
        <Field label="Time limit (minutes)" hint="School default; grade and individual rules can add time.">
          <TextInput type="number" min={1} max={60} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 0)} />
        </Field>
        <Field label="Simultaneous passes" hint="Approvals above this need an audited override.">
          <TextInput type="number" min={1} max={40} value={max} onChange={(e) => setMax(Number(e.target.value) || 0)} />
        </Field>
        <Field label="Approval">
          <Select value={approval} onChange={(e) => setApproval(e.target.value as DestinationPolicy["approval"])}>
            <option value="teacher">Teacher approval</option>
            <option value="auto">Automatic approval</option>
          </Select>
        </Field>
        <Field label="Offered to students">
          <Select value={enabled ? "yes" : "no"} onChange={(e) => setEnabled(e.target.value === "yes")}>
            <option value="yes">Yes</option>
            <option value="no">No — temporarily disabled</option>
          </Select>
        </Field>
        <Field label="Reason for the change" className="sm:col-span-2" hint="Optional. Saved to the change history.">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value.slice(0, 120))} placeholder="e.g. Library staffing reduced this week" />
        </Field>
      </div>
      {!valid && <p className="mt-3 text-[13px] text-crit-ink">Use 1–60 minutes and 1–40 simultaneous passes.</p>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!valid} onClick={save}>
          Save changes
        </Button>
      </div>
    </Modal>
  );
}

const UNTIL_OPTIONS = [
  { value: "", label: "Until I reopen it" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "eod", label: "End of the school day" },
];

function StatusDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const toast = useToast();
  const d = getDestination(id);
  const p = state.settings.policies[id];
  const [status, setStatus] = useState<DestinationPolicy["status"]>(p.status === "available" ? "closed" : "available");
  const [reason, setReason] = useState(p.status === "available" ? "" : (p.statusReason ?? ""));
  const [until, setUntil] = useState("");
  const needsReason = status !== "available";
  const valid = !needsReason || reason.trim().length >= 3;
  const untilMs = until === "" ? undefined : until === "eod" ? new Date(now).setUTCHours(15, 20, 0, 0) : now + Number(until) * 60_000;
  const active = state.passes.filter((x) => x.status === "active" && x.destinationId === id).length;

  const save = () => {
    if (!valid) return;
    actions.updatePolicy(id, needsReason ? { status, statusReason: reason.trim(), statusUntil: untilMs } : { status: "available" }, needsReason ? reason.trim() : "Reopened");
    toast(needsReason ? `${d.name} marked ${STATUS_LABEL[status].toLowerCase()}` : `${d.name} reopened`);
    onClose();
  };

  return (
    <Modal title={`${d.name} availability`} description={`Currently: ${STATUS_LABEL[p.status]}`} onClose={onClose} size="sm">
      <div className="space-y-4">
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as DestinationPolicy["status"])}>
            <option value="available">Available</option>
            <option value="unavailable">Temporarily unavailable</option>
            <option value="closed">Closed</option>
          </Select>
        </Field>
        {needsReason && (
          <>
            <Field label="Reason shown to students and staff">
              <TextInput value={reason} onChange={(e) => setReason(e.target.value.slice(0, 100))} placeholder="e.g. Cleaning in progress" />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {["Cleaning in progress", "Maintenance", "Staff unavailable", "Supervised event"].map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full border border-line-strong px-2.5 py-1 text-xs font-medium text-ink-2 hover:border-brand-300">
                  {r}
                </button>
              ))}
            </div>
            <Field label="Reopen automatically" hint={untilMs ? `At ${formatClock(untilMs)}` : undefined}>
              <Select value={until} onChange={(e) => setUntil(e.target.value)}>
                {UNTIL_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            {active > 0 && <p className="rounded-xl bg-warn-bg/60 px-3 py-2 text-[13px] text-ink">{active} active {active === 1 ? "pass is" : "passes are"} already going here. They continue; new requests are blocked.</p>}
          </>
        )}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!valid} variant={needsReason ? "danger" : "success"} onClick={save}>
          {needsReason ? `Mark ${STATUS_LABEL[status].toLowerCase()}` : "Reopen"}
        </Button>
      </div>
    </Modal>
  );
}
