"use client";

import { Cable, Copy, KeyRound, Mail, Trash2, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { GroupHeading } from "@/components/destination";
import { Field, Select, TextInput, useToast } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatClock } from "@/lib/format";
import { FACILITIES, TEACHERS, bathroomGroups, getFacility } from "@/lib/school";
import type { FacilityId, Role } from "@/lib/types";
import { api, useSession } from "@/state/demo";

interface Member {
  id: string;
  role: Role;
  name: string;
  email: string;
  demo: boolean;
  joinedAt: number;
  isYou: boolean;
}
interface Invitation {
  id: string;
  email: string;
  role: Role;
  name: string;
  createdAt: number;
  expiresAt: number;
}
interface Device {
  id: string;
  name: string;
  facilityIds: FacilityId[];
  createdAt: number;
  lastSeenAt: number | null;
  revoked: boolean;
}

const ROLE_LABEL: Record<Role, string> = { student: "Student", teacher: "Teacher", admin: "Administrator" };
const fmtDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * People and devices: who belongs to this school, pending invitations, and
 * the device keys that let approved doorway counters send anonymous counts.
 * All of it is read from and written to the server, scoped to this school.
 */
export function PeopleView() {
  const session = useSession();
  if (session.mode === "local") {
    return (
      <>
        <PageHeader title="People and devices" description="Invite staff and students, and connect approved doorway counters." />
        <EmptyState
          icon={Users}
          title="Not available in the offline preview"
          body="This copy of RealPass runs in your browser without a server, so there are no accounts to manage. On a RealPass server, administrators invite people here and each person signs in with their own email and password."
        />
      </>
    );
  }
  return <ServerPeople demo={session.demo} />;
}

function ServerPeople({ demo }: { demo: boolean }) {
  const toast = useToast();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; action: string; run: () => Promise<void> } | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, i, d] = await Promise.all([
        api<{ members: Member[] }>("/api/members"),
        demo ? Promise.resolve(null) : api<{ invitations: Invitation[] }>("/api/invitations"),
        demo ? Promise.resolve(null) : api<{ devices: Device[] }>("/api/devices"),
      ]);
      if (!m.ok) return setError(m.data.error ?? "Couldn't load members.");
      setMembers(m.data.members);
      if (i?.ok) setInvites(i.data.invitations);
      if (d?.ok) setDevices(d.data.devices);
      setError(null);
    } catch {
      setError("Couldn't reach the RealPass server.");
    }
  }, [demo]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const post = async (path: string, body: unknown, done: string) => {
    const r = await api(path, body);
    if (r.ok) toast(done, "good");
    else toast(r.data.error ?? "That didn't work.", "warn");
    await load();
  };

  return (
    <>
      <PageHeader title="People and devices" description="Who can sign in to this school, pending invitations, and approved doorway counters." />
      {demo && (
        <p role="note" className="mb-5 rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
          <strong>Demo school.</strong> It uses three fixed fictional accounts (student, teacher, administrator) with no passwords. Invitations and device keys work only in real schools.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-5 rounded-xl border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
          {error}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card title="Members" icon={Users} subtitle={members ? `${members.length} active` : "Loading…"}>
          {members?.length ? (
            <ul className="divide-y divide-line">
              {members.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-ink">
                      {m.name} {m.isYou && <span className="font-normal text-ink-3">(you)</span>}
                    </div>
                    <div className="truncate text-xs text-ink-3">{m.demo ? "Fictional demo account" : m.email}</div>
                  </div>
                  <Badge tone={m.role === "admin" ? "navy" : m.role === "teacher" ? "brand" : "neutral"}>{ROLE_LABEL[m.role]}</Badge>
                  {!demo && !m.isYou && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Trash2}
                      aria-label={`Remove ${m.name}`}
                      onClick={() =>
                        setConfirm({
                          title: `Remove ${m.name}?`,
                          body: "They'll be signed out right away and can't sign in to this school again unless you invite them. Their past passes stay in the records.",
                          action: "Remove",
                          run: () => post("/api/members/remove", { id: m.id }, `${m.name} removed.`),
                        })
                      }
                    >
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            members && <p className="text-sm text-ink-3">No members yet.</p>
          )}
        </Card>

        {!demo && <InviteCard onDone={load} />}
      </div>

      {!demo && (
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <Card title="Pending invitations" icon={Mail}>
            {invites.length ? (
              <ul className="divide-y divide-line">
                {invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-ink">{i.name || i.email}</div>
                      <div className="truncate text-xs text-ink-3">
                        {i.email} · {ROLE_LABEL[i.role]} · expires {fmtDate(i.expiresAt)}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setConfirm({
                          title: "Cancel this invitation?",
                          body: `The link sent to ${i.email} will stop working.`,
                          action: "Cancel invitation",
                          run: () => post("/api/invitations/revoke", { id: i.id }, "Invitation cancelled."),
                        })
                      }
                    >
                      Cancel
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">No pending invitations.</p>
            )}
          </Card>
          <DevicesCard
            devices={devices}
            onDone={load}
            onRevoke={(d) =>
              setConfirm({
                title: `Turn off ${d.name}?`,
                body: "Its key stops working immediately. The bathrooms it covered go back to using pass records.",
                action: "Turn off device",
                run: () => post("/api/devices/revoke", { id: d.id }, `${d.name} turned off.`),
              })
            }
          />
        </div>
      )}

      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" onMouseDown={() => setConfirm(null)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="people-confirm" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
            <h2 id="people-confirm" className="font-display text-lg font-semibold text-ink">
              {confirm.title}
            </h2>
            <p className="mt-1 text-sm text-ink-2">{confirm.body}</p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Keep it
              </Button>
              <Button
                onClick={() => {
                  const c = confirm;
                  setConfirm(null);
                  void c.run();
                }}
              >
                {confirm.action}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function OneTimeSecret({ label, value, note }: { label: string; value: string; note: string }) {
  const toast = useToast();
  return (
    <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50 p-3">
      <div className="text-[13px] font-semibold text-ink">{label}</div>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1.5 font-mono text-[12px] text-ink ring-1 ring-line">{value}</code>
        <Button
          variant="secondary"
          size="sm"
          icon={Copy}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(
              () => toast("Copied.", "good"),
              () => toast("Couldn't copy. Select the text and copy it.", "warn"),
            );
          }}
        >
          Copy
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-ink-3">{note}</p>
    </div>
  );
}

function InviteCard({ onDone }: { onDone: () => void }) {
  const [role, setRole] = useState<Role>("teacher");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [grade, setGrade] = useState("9");
  const [teacherId, setTeacherId] = useState("");
  const [title, setTitle] = useState("Ms.");
  const [subject, setSubject] = useState("");
  const [room, setRoom] = useState("");
  const [floor, setFloor] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setLink(null);
    const body: Record<string, unknown> = { role, name, email };
    if (role === "student") Object.assign(body, { grade: Number(grade), teacherId });
    if (role === "teacher") Object.assign(body, { title, subject, room, floor: Number(floor) });
    try {
      const r = await api<{ token: string }>("/api/invitations", body);
      if (!r.ok) setError(r.data.error ?? "Couldn't create the invitation.");
      else {
        setLink(`${window.location.origin}/app/invite#token=${r.data.token}`);
        setName("");
        setEmail("");
        onDone();
      }
    } catch {
      setError("Couldn't reach the RealPass server.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Invite someone" icon={UserPlus}>
      <form onSubmit={submit} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)} className="h-11 w-full">
              <option value="teacher">Teacher</option>
              <option value="student">Student</option>
              <option value="admin">Administrator</option>
            </Select>
          </Field>
          <Field label="Full name">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="h-11 w-full" />
          </Field>
        </div>
        <Field label="Email">
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="h-11 w-full" />
        </Field>
        {role === "student" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Grade">
              <Select value={grade} onChange={(e) => setGrade(e.target.value)} className="h-11 w-full">
                {[9, 10, 11, 12].map((g) => (
                  <option key={g} value={g}>
                    Grade {g}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Homeroom teacher">
              <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required className="h-11 w-full">
                <option value="">{TEACHERS.length ? "Choose a teacher" : "Invite a teacher first"}</option>
                {TEACHERS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} · Room {t.room}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {role === "teacher" && (
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Title">
              <Select value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 w-full">
                {["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            </Field>
            <Field label="Subject">
              <TextInput value={subject} onChange={(e) => setSubject(e.target.value)} required className="h-11 w-full" />
            </Field>
            <Field label="Room">
              <TextInput value={room} onChange={(e) => setRoom(e.target.value)} required className="h-11 w-full" />
            </Field>
            <Field label="Floor">
              <Select value={floor} onChange={(e) => setFloor(e.target.value)} className="h-11 w-full">
                {[1, 2, 3].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-crit-ink">
            {error}
          </p>
        )}
        <Button type="submit" icon={UserPlus} className="h-11" disabled={busy}>
          {busy ? "Creating…" : "Create invitation link"}
        </Button>
      </form>
      {link && <OneTimeSecret label="Invitation link (shown once)" value={link} note="RealPass doesn't send email yet. Copy this link and send it to the person yourself. It works once and expires in 7 days." />}
    </Card>
  );
}

function DevicesCard({ devices, onDone, onRevoke }: { devices: Device[]; onDone: () => void; onRevoke: (d: Device) => void }) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<FacilityId[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setKey(null);
    try {
      const r = await api<{ token: string }>("/api/devices", { name, facilityIds: picked });
      if (!r.ok) setError(r.data.error ?? "Couldn't create the device key.");
      else {
        setKey(r.data.token);
        setName("");
        setPicked([]);
        onDone();
      }
    } catch {
      setError("Couldn't reach the RealPass server.");
    } finally {
      setBusy(false);
    }
  };

  const active = devices.filter((d) => !d.revoked);
  return (
    <Card title="Doorway counters" icon={Cable} subtitle="Approved hardware that sends anonymous in/out counts">
      {active.length ? (
        <ul className="mb-4 divide-y divide-line">
          {active.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-ink">{d.name}</div>
                <div className="truncate text-xs text-ink-3">
                  {d.facilityIds.map((f) => FACILITIES.find((x) => x.id === f)?.name ?? f).join(", ")} · {d.lastSeenAt ? `last report ${formatClock(d.lastSeenAt)}` : "has not reported yet"}
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => onRevoke(d)}>
                Turn off
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-ink-3">No devices connected. Without one, bathroom availability comes from pass records.</p>
      )}
      <form onSubmit={submit} className="grid gap-3 border-t border-line pt-4">
        <Field label="Device name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 2nd floor east counter" required minLength={2} className="h-11 w-full" />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold text-ink">Bathroom entrances it covers</legend>
          <div className="space-y-3">
            {bathroomGroups().map((g) => (
              <div key={g.key} role="group" aria-label={g.label}>
                <GroupHeading>{g.label}</GroupHeading>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {g.ids.map(getFacility).map((f) => (
                    <label key={f.id} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-ink ring-1 ring-line">
                      <input type="checkbox" className="size-4" checked={picked.includes(f.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.id] : p.filter((x) => x !== f.id)))} />
                      {f.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm font-medium text-crit-ink">
            {error}
          </p>
        )}
        <Button type="submit" icon={KeyRound} className="h-11" disabled={busy || !picked.length}>
          {busy ? "Creating…" : "Create device key"}
        </Button>
      </form>
      {key && <OneTimeSecret label="Device key (shown once)" value={key} note="Enter this key in the sensor's settings. RealPass only stores a fingerprint of it, so it can't be shown again." />}
    </Card>
  );
}
