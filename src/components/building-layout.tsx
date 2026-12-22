"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { AREA_KINDS, AREA_KIND_IDS, sortFloors, type Area, type AreaKind, type Floor } from "@/lib/building";
import { AREAS, BUILDINGS, DESTINATIONS, FLOORS, FLOOR_LABEL, GENDER_LABEL, SCHOOL } from "@/lib/school";
import { useSession } from "@/state/demo";
import { FormError, attempt } from "./account";
import { Field, Modal, Select, TextInput, useConfirm, useToast } from "./overlay";
import { Badge, Button, Card, FloorDot, Toggle } from "./ui";

type Edit =
  | { kind: "building"; id?: string; name: string }
  | { kind: "floor"; floor?: Floor; buildingId: string }
  | { kind: "area"; area?: Area; floor: number }
  | { kind: "bathroom"; floor: number };

/**
 * The school's own building. A new school starts with three floors and seven
 * bathrooms, and changes that here: nothing in RealPass depends on those numbers.
 */
export function BuildingLayout() {
  const session = useSession();
  const canEdit = session.mode === "server" && !SCHOOL.demo;
  const confirm = useConfirm();
  const toast = useToast();
  const [edit, setEdit] = useState<Edit | null>(null);

  const remove = async (what: string, body: Record<string, unknown>, extra = "") => {
    const r = await confirm({ title: `Remove ${what}?`, body: `Older numbers and the change history keep its name. ${extra}`.trim(), confirmLabel: "Remove", tone: "danger" });
    if (!r.ok) return;
    const done = await attempt("/api/building", body);
    toast(done.error ?? `${what} removed.`, done.error ? "warn" : "good");
  };
  const several = BUILDINGS.length > 1;

  return (
    <div className="space-y-6">
      {!canEdit && (
        <p role="note" className="rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
          <strong>Demo school.</strong> Its building can&apos;t be changed. In a real school, an administrator adds and removes buildings, floors, bathrooms and shared areas here.
        </p>
      )}
      {BUILDINGS.map((b) => (
        <section key={b.id} aria-label={b.name}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-1 font-display text-lg font-semibold text-ink">{b.name}</h2>
            {canEdit && (
              <>
                <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit({ kind: "building", id: b.id, name: b.name })}>
                  Rename
                </Button>
                {several && (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void remove(b.name, { op: "remove-building", id: b.id })}>
                    Remove
                  </Button>
                )}
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => setEdit({ kind: "floor", buildingId: b.id })}>
                  Add a floor
                </Button>
              </>
            )}
          </div>
          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {sortFloors(FLOORS, BUILDINGS)
              .filter((f) => f.buildingId === b.id)
              .map((f) => {
                const bathrooms = DESTINATIONS.filter((d) => d.kind === "bathroom" && d.floor === f.number);
                const areas = AREAS.filter((a) => a.floor === f.number);
                return (
                  <Card
                    key={f.number}
                    title={
                      <span className="inline-flex items-center gap-2">
                        <FloorDot floor={f.number} /> {f.name}
                      </span>
                    }
                    action={
                      canEdit && (
                        <span className="flex gap-1">
                          <Button size="sm" variant="ghost" aria-label={`Edit ${f.name}`} icon={Pencil} onClick={() => setEdit({ kind: "floor", floor: f, buildingId: b.id })}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" aria-label={`Remove ${f.name}`} icon={Trash2} onClick={() => void remove(f.name, { op: "remove-floor", number: f.number })}>
                            Remove
                          </Button>
                        </span>
                      )
                    }
                  >
                    <h3 className="mb-1.5 text-xs font-semibold text-ink-2">Bathrooms</h3>
                    <ul className="divide-y divide-line">
                      {bathrooms.map((d) => (
                        <li key={d.id} className="flex items-center gap-2 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-ink">{d.name}</span>
                            <span className="block truncate text-xs text-ink-3">{d.location || GENDER_LABEL[d.gender ?? "neutral"]}</span>
                          </span>
                          {canEdit && (
                            <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${d.name}`} onClick={() => void remove(d.name, { op: "remove-bathroom", id: d.id }, "Students can't ask for a pass to it any more.")}>
                              Remove
                            </Button>
                          )}
                        </li>
                      ))}
                      {!bathrooms.length && <li className="py-2 text-[13px] text-ink-3">None</li>}
                    </ul>
                    {canEdit && (
                      <Button size="sm" variant="secondary" icon={Plus} className="mt-2" onClick={() => setEdit({ kind: "bathroom", floor: f.number })}>
                        Add a bathroom
                      </Button>
                    )}
                    <h3 className="mb-1.5 mt-5 text-xs font-semibold text-ink-2">Shared areas</h3>
                    <ul className="divide-y divide-line">
                      {areas.map((a) => (
                        <li key={a.id} className="flex items-center gap-2 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-ink">{a.name}</span>
                            <span className="block text-xs text-ink-3">
                              {AREA_KINDS[a.kind]}
                              {a.capacity ? ` · crowded at ${a.capacity} people` : ""}
                            </span>
                          </span>
                          {canEdit && (
                            <>
                              <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${a.name}`} onClick={() => setEdit({ kind: "area", area: a, floor: f.number })}>
                                Edit
                              </Button>
                              <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${a.name}`} onClick={() => void remove(a.name, { op: "remove-area", id: a.id })}>
                                Remove
                              </Button>
                            </>
                          )}
                        </li>
                      ))}
                      {!areas.length && <li className="py-2 text-[13px] text-ink-3">None</li>}
                    </ul>
                    {canEdit && (
                      <Button size="sm" variant="secondary" icon={Plus} className="mt-2" onClick={() => setEdit({ kind: "area", floor: f.number })}>
                        Add an area
                      </Button>
                    )}
                  </Card>
                );
              })}
          </div>
        </section>
      ))}
      {canEdit && (
        <Button variant="secondary" icon={Plus} onClick={() => setEdit({ kind: "building", name: "" })}>
          Add a building
        </Button>
      )}
      <p className="text-[13px] text-ink-3">
        Bathrooms, changing rooms and locker rooms can&apos;t be shared areas, because a shared area can get a camera. <Badge tone="muted">Every change is in the change history</Badge>
      </p>
      {edit && <EditDialog edit={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

const TITLE = { building: ["Add a building", "Rename the building"], floor: ["Add a floor", "Edit the floor"], area: ["Add a shared area", "Edit the area"], bathroom: ["Add a bathroom", ""] } as const;

function EditDialog({ edit, onClose }: { edit: Edit; onClose: () => void }) {
  const toast = useToast();
  const old = edit.kind === "building" ? edit.id : edit.kind === "floor" ? edit.floor : edit.kind === "area" ? edit.area : undefined;
  const [name, setName] = useState(edit.kind === "building" ? edit.name : edit.kind === "floor" ? (edit.floor?.name ?? "") : edit.kind === "area" ? (edit.area?.name ?? "") : "");
  const [level, setLevel] = useState(() => (edit.kind === "floor" ? String(edit.floor?.level ?? Math.max(0, ...FLOORS.filter((f) => f.buildingId === edit.buildingId).map((f) => f.level)) + 1) : "1"));
  const [kind, setKind] = useState<AreaKind>(edit.kind === "area" ? (edit.area?.kind ?? "hallway") : "hallway");
  const [floor, setFloor] = useState(String(edit.kind === "area" || edit.kind === "bathroom" ? edit.floor : 1));
  const [capacity, setCapacity] = useState(edit.kind === "area" ? String(edit.area?.capacity ?? "") : "4");
  const [add, setAdd] = useState(edit.kind === "area" ? (edit.area?.addCameras ?? false) : false);
  const [gender, setGender] = useState("neutral");
  const [location, setLocation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const body = (): Record<string, unknown> => {
    const n = name.trim();
    if (edit.kind === "building") return edit.id ? { op: "rename-building", id: edit.id, name: n } : { op: "add-building", name: n };
    if (edit.kind === "floor") return edit.floor ? { op: "change-floor", number: edit.floor.number, name: n, level: Number(level) } : { op: "add-floor", buildingId: edit.buildingId, name: n, level: Number(level) };
    if (edit.kind === "bathroom") return { op: "add-bathroom", name: n, gender, floor: Number(floor), capacity: Number(capacity), ...(location.trim() && { location: location.trim() }) };
    const more = { name: n, floor: Number(floor), addCameras: add, ...(capacity.trim() && { capacity: Number(capacity) }) };
    return edit.area ? { op: "change-area", id: edit.area.id, ...more } : { op: "add-area", kind, ...more };
  };

  return (
    <Modal title={TITLE[edit.kind][old ? 1 : 0]} onClose={onClose} size="sm">
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await attempt("/api/building", body());
          setBusy(false);
          if (r.error !== undefined) return setError(r.error);
          toast("Saved. It shows everywhere in a few seconds.", "good");
          onClose();
        }}
      >
        <Field label="Name">
          <TextInput value={name} required maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={{ building: "e.g. Science wing", floor: "e.g. Basement", area: "e.g. East hallway", bathroom: "e.g. Gym all-gender" }[edit.kind]} />
        </Field>
        {edit.kind === "floor" && (
          <Field label="Level" hint="Only for the order: 0 is the ground floor, −1 a basement.">
            <TextInput type="number" min={-10} max={200} required value={level} onChange={(e) => setLevel(e.target.value)} />
          </Field>
        )}
        {edit.kind === "area" && !edit.area && (
          <Field label="What is it?">
            <Select value={kind} onChange={(e) => setKind(e.target.value as AreaKind)}>
              {AREA_KIND_IDS.map((k) => (
                <option key={k} value={k}>
                  {AREA_KINDS[k]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {edit.kind === "bathroom" && (
          <Field label="Who is it for?">
            <Select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="neutral">Everyone (all-gender)</option>
              <option value="boys">Boys</option>
              <option value="girls">Girls</option>
            </Select>
          </Field>
        )}
        {(edit.kind === "area" || edit.kind === "bathroom") && (
          <>
            <Field label="Floor">
              <Select value={floor} onChange={(e) => setFloor(e.target.value)}>
                {sortFloors(FLOORS, BUILDINGS).map((f) => (
                  <option key={f.number} value={f.number}>
                    {FLOOR_LABEL[f.number]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={edit.kind === "bathroom" ? "How many people fit?" : "Crowded at how many people? (optional)"} hint={edit.kind === "area" ? "Without a number there is no crowding alert for it." : undefined}>
              <TextInput type="number" min={1} max={edit.kind === "bathroom" ? 50 : 5000} required={edit.kind === "bathroom"} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
            </Field>
          </>
        )}
        {edit.kind === "bathroom" && (
          <Field label="Where is it? (optional)">
            <TextInput value={location} maxLength={80} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. By Room 214" />
          </Field>
        )}
        {edit.kind === "area" && <Toggle label="Add up its cameras" description="On when each camera sees a different part. Off when their views overlap: then the highest number counts." checked={add} onChange={setAdd} />}
        <FormError>{error}</FormError>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
