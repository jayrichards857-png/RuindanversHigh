"use client";

import { Cable, FileSpreadsheet, KeyRound, LifeBuoy, LogOut, Mail, Pencil, Search, ShieldOff, Unlink, Trash2, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { attempt, OneTimeSecret, PasswordPrompt } from "@/components/account";
import { GroupHeading } from "@/components/destination";
import { Field, Modal, Select, TextInput, useToast } from "@/components/overlay";
import { AddPeople, SendLinks, people } from "@/components/roster";
import { Badge, Button, Card, EmptyState, PageHeader, Segmented } from "@/components/ui";
import { formatClock } from "@/lib/format";
import { FACILITIES, STUDENTS, TEACHERS, bathroomGroups, classLine, currentTeachers, findTeacher, getFacility } from "@/lib/school";
import type { FacilityId, Role } from "@/lib/types";
import { api, useDemo, useSession } from "@/state/demo";

interface Member {
  id: string;
  role: Role;
  name: string;
  email: string;
  demo: boolean;
  /** null = was added, but has never signed in. */
  joinedAt: number | null;
  twoStep: boolean;
  isYou: boolean;
  personId: string | null;
  signsInWith: string[];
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

const ROLE_LABEL: Record<Role, string> = { student: "Student", teacher: "Teacher", monitor: "Hall monitor", admin: "Administrator" };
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
          body="This copy of HallTempo runs in your browser without a server, so there are no accounts to manage. On a HallTempo server, administrators invite people here and each person signs in with their own email and password."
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
  const [helping, setHelping] = useState<Member | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState<string[] | null>(null);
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
      setError("Couldn't reach the HallTempo server.");
    }
  }, [demo]);

  // Again when someone joins, or a student is erased.
  useDemo();
  const roster = `${STUDENTS.length}/${TEACHERS.length}/${STUDENTS.filter((s) => s.left).length}`;
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load, roster]);

  const post = async (path: string, body: unknown, done: string) => {
    const r = await api(path, body);
    if (r.ok) toast(done, "good");
    else toast(r.data.error ?? "That didn't work.", "warn");
    await load();
  };

  const waiting = (members ?? []).filter((m) => m.joinedAt === null && !m.demo);

  return (
    <>
      <PageHeader
        title="People and devices"
        description="Who can sign in to this school, pending invitations, and approved doorway counters."
        actions={
          demo ? undefined : (
            <Button icon={FileSpreadsheet} onClick={() => setAdding(true)}>
              Add many people
            </Button>
          )
        }
      />
      {demo && (
        <p role="note" className="mb-5 rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
          <strong>Demo school.</strong> It uses four fixed fictional accounts (student, teacher, hall monitor, administrator) with no passwords. Invitations and device keys work only in real schools.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-5 rounded-xl border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
          {error}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <MembersCard
          members={members}
          demo={demo}
          onLinks={setLinking}
          onHelp={setHelping}
          onEdit={setEditing}
          onRemove={(m) =>
            setConfirm({
              title: `Remove ${m.name}?`,
              body: "They'll be signed out right away and can't sign in to this school again unless you invite them. Their past passes stay in the records.",
              action: "Remove",
              run: () => post("/api/members/remove", { id: m.id }, `${m.name} removed.`),
            })
          }
        />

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

      {adding && (
        <AddPeople
          onClose={() => setAdding(false)}
          onDone={load}
          onLinks={() => {
            setAdding(false);
            setLinking(waiting.map((m) => m.id));
          }}
        />
      )}
      {linking && <SendLinks ids={linking} onClose={() => setLinking(null)} onDone={load} />}
      {editing && <EditPerson member={editing} onClose={() => setEditing(null)} onDone={load} />}
      {helping && <SignInHelp member={helping} onClose={() => setHelping(null)} onDone={load} />}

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

const PAGE = 25;
type Filter = Role | "all" | "waiting";
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Grade and homeroom, or subject and room. */
function detailsOf(m: Member): string {
  if (m.role === "student") {
    const s = STUDENTS.find((x) => x.id === m.personId);
    return s ? `Grade ${s.grade} · ${findTeacher(s.teacherId)?.displayName ?? "No homeroom"}` : "";
  }
  const t = m.role === "teacher" && m.personId ? findTeacher(m.personId) : undefined;
  return t ? [t.subject, t.room].filter(Boolean).join(" · ") : "";
}

function MembersCard({ members, demo, onLinks, onHelp, onEdit, onRemove }: { members: Member[] | null; demo: boolean; onLinks: (ids: string[]) => void; onHelp: (m: Member) => void; onEdit: (m: Member) => void; onRemove: (m: Member) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const all = members ?? [];
  const waiting = all.filter((m) => m.joinedAt === null && !m.demo);
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = all.filter((m) => {
    if (filter === "waiting" ? m.joinedAt !== null : filter !== "all" && m.role !== filter) return false;
    const text = plain(`${m.name} ${m.email ?? ""} ${detailsOf(m)}`);
    return words.every((w) => text.includes(w));
  });
  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = found.slice(at * PAGE, (at + 1) * PAGE);
  const count = (r: Role) => all.filter((m) => m.role === r).length;
  const options: { value: Filter; label: string }[] = [
    { value: "all", label: `All ${all.length}` },
    ...(["student", "teacher", "monitor", "admin"] as Role[]).filter(count).map((r) => ({ value: r, label: `${ROLE_LABEL[r]}s ${count(r)}` })),
    ...(waiting.length ? [{ value: "waiting" as const, label: `Not signed in yet ${waiting.length}` }] : []),
  ];
  const go = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };

  return (
    <Card title="Members" icon={Users} subtitle={members ? `${members.length} active` : "Loading…"}>
      {waiting.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 basis-56 text-ink">
            <strong>{people(waiting.length)}</strong> {waiting.length === 1 ? "has" : "have"} been added but never signed in.
          </p>
          <Button size="sm" icon={Mail} onClick={() => onLinks(waiting.map((m) => m.id))}>
            {waiting.length === 1 ? "Send a sign-in link" : "Send sign-in links"}
          </Button>
        </div>
      )}
      {all.length > 6 && (
        <div className="mb-3 space-y-3">
          <label className="relative block">
            <span className="sr-only">Search people</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <TextInput type="search" value={query} onChange={(e) => go(setQuery)(e.target.value)} placeholder="Search by name, email, room or homeroom" className="h-11 w-full pl-9" />
          </label>
          <Segmented label="Show" size="sm" value={options.some((o) => o.value === filter) ? filter : "all"} onChange={go(setFilter)} options={options} />
        </div>
      )}
      {members && !shown.length && <p className="py-4 text-sm text-ink-3">{all.length ? "Nobody matches." : "No members yet."}</p>}
      <ul className="divide-y divide-line">
        {shown.map((m) => {
          const manage = !demo && !m.isYou;
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1 basis-44">
                <div className="truncate text-sm font-semibold text-ink">
                  {m.name} {m.isYou && <span className="font-normal text-ink-3">(you)</span>}
                </div>
                <div className="truncate text-xs text-ink-3">{m.demo ? "Fictional demo account" : m.email}</div>
                {detailsOf(m) && <div className="truncate text-xs text-ink-3">{detailsOf(m)}</div>}
              </div>
              {m.joinedAt === null && !m.demo && <Badge tone="warn">Not signed in yet</Badge>}
              <Badge tone={m.role === "admin" ? "navy" : m.role === "teacher" ? "brand" : "neutral"}>{ROLE_LABEL[m.role]}</Badge>
              {manage && (
                <div className="flex flex-wrap items-center">
                  {(m.role === "student" || m.role === "teacher") && (
                    <Button variant="ghost" size="sm" icon={Pencil} aria-label={`Edit ${m.name}`} onClick={() => onEdit(m)}>
                      Edit
                    </Button>
                  )}
                  {m.joinedAt === null ? (
                    <Button variant="ghost" size="sm" icon={Mail} aria-label={`Send ${m.name} a sign-in link`} onClick={() => onLinks([m.id])}>
                      Sign-in link
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" icon={LifeBuoy} aria-label={`Help ${m.name} sign in`} onClick={() => onHelp(m)}>
                      Sign-in help
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Remove ${m.name}`} onClick={() => onRemove(m)}>
                    Remove
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm text-ink-2">
          <Button variant="secondary" size="sm" disabled={at === 0} onClick={() => setPage(at - 1)}>
            Previous
          </Button>
          <span className="tabular" aria-live="polite">
            {at * PAGE + 1}–{at * PAGE + shown.length} of {found.length.toLocaleString("en-US")}
          </span>
          <Button variant="secondary" size="sm" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
            Next
          </Button>
        </div>
      )}
    </Card>
  );
}

const TITLES = ["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."];

/** Grade and homeroom of a student; title, subject and room of a teacher. */
function EditPerson({ member: m, onClose, onDone }: { member: Member; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const student = STUDENTS.find((x) => x.id === m.personId);
  const teacher = m.role === "teacher" && m.personId ? findTeacher(m.personId) : undefined;
  const words = m.name.split(" ");
  const [first, setFirst] = useState(student?.firstName ?? words[0]);
  const [last, setLast] = useState(student?.lastName ?? words.slice(1).join(" "));
  const [grade, setGrade] = useState(String(student?.grade ?? 9));
  const [homeroom, setHomeroom] = useState(student?.teacherId ?? "");
  const [title, setTitle] = useState(TITLES.find((t) => teacher?.displayName.startsWith(`${t} `)) ?? "");
  const [subject, setSubject] = useState(teacher?.subject ?? "");
  const [room, setRoom] = useState(teacher?.room ?? "");
  const [floor, setFloor] = useState(String(teacher?.floor ?? 1));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt("/api/members/edit", { id: m.id, firstName: first, lastName: last, ...(student ? { grade: Number(grade), teacherId: homeroom } : { title, subject, room, floor: Number(floor) }) });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    toast(`Saved ${first} ${last}.`, "good");
    onDone();
    onClose();
  };
  return (
    <Modal title={`Edit ${m.name}`} description={m.email} onClose={onClose}>
      <form onSubmit={save} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="First name">
            <TextInput value={first} onChange={(e) => setFirst(e.target.value)} required maxLength={60} className="h-11 w-full" />
          </Field>
          <Field label="Last name">
            <TextInput value={last} onChange={(e) => setLast(e.target.value)} required maxLength={60} className="h-11 w-full" />
          </Field>
        </div>
        {student ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Grade">
              <GradeSelect value={grade} onChange={setGrade} />
            </Field>
            <Field label="Homeroom teacher">
              <HomeroomSelect value={homeroom} onChange={setHomeroom} />
            </Field>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title">
              <Select value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 w-full">
                <option value="">None</option>
                {TITLES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            </Field>
            <Field label="Subject">
              <TextInput value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={60} className="h-11 w-full" />
            </Field>
            <Field label="Room">
              <TextInput value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} className="h-11 w-full" />
            </Field>
            <Field label="Floor">
              <FloorSelect value={floor} onChange={setFloor} />
            </Field>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-crit-ink">
            {error}
          </p>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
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

type Pick = { value: string; onChange: (v: string) => void };
const GradeSelect = ({ value, onChange }: Pick) => (
  <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-full">
    {[9, 10, 11, 12].map((g) => (
      <option key={g} value={g}>
        Grade {g}
      </option>
    ))}
  </Select>
);
const FloorSelect = ({ value, onChange }: Pick) => (
  <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-full">
    {[1, 2, 3].map((f) => (
      <option key={f}>{f}</option>
    ))}
  </Select>
);
const HomeroomSelect = ({ value, onChange }: Pick) => (
  <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-full">
    <option value="">None (they choose their class each time)</option>
    {currentTeachers().map((t) => (
      <option key={t.id} value={t.id}>
        {classLine(t)}
      </option>
    ))}
  </Select>
);

const ASK = {
  "reset-link": { title: (n: string) => `Make a reset link for ${n}?`, text: "Whoever opens the link can set this person's password. Give it only to them.", action: "Make the link" },
  "two-step-off": { title: (n: string) => `Turn off two-step sign-in for ${n}?`, text: "Only do this if you're sure it's really them asking. They can turn it on again with a new phone.", action: "Turn off" },
  unlink: { title: (n: string) => `Unlink the account of ${n}?`, text: "The next person who signs in there with this email address becomes this person in HallTempo. Someone without a password gets in right away.", action: "Unlink" },
};

/** For someone who can't get in: a reset link, two-step sign-in off, or signed out everywhere. */
function SignInHelp({ member: m, onClose, onDone }: { member: Member; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { hasPassword } = useSession();
  const [ask, setAsk] = useState<keyof typeof ASK | null>(null);
  const [link, setLink] = useState<{ url: string; emailed: boolean } | null>(null);
  const run = async (action: string, password?: string): Promise<string | null> => {
    const r = await attempt<{ token?: string; emailed?: boolean; ended?: number }>("/api/members/help", { id: m.id, action, password });
    if (r.error !== undefined) return r.error;
    if (r.data.token) setLink({ url: `${window.location.origin}/app/reset#token=${r.data.token}`, emailed: Boolean(r.data.emailed) });
    else toast(action === "sign-out" ? `${m.name} is signed out everywhere.` : action === "unlink" ? `${m.name} is unlinked. The next sign-in links the new account.` : `Two-step sign-in is off for ${m.name}.`);
    setAsk(null);
    onDone();
    return null;
  };
  if (ask)
    return (
      <PasswordPrompt
        title={ASK[ask].title(m.name)}
        description={ASK[ask].text}
        action={ASK[ask].action}
        danger={ask !== "reset-link"}
        hasPassword={hasPassword}
        onClose={() => setAsk(null)}
        run={(password) => run(ask, password)}
      />
    );
  const row = (icon: typeof KeyRound, title: string, text: string, label: string, onClick: () => void) => (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-semibold text-ink">{title}</div>
        <p className="text-[13px] text-ink-3">{text}</p>
      </div>
      <Button variant="secondary" size="sm" icon={icon} onClick={onClick}>
        {label}
      </Button>
    </li>
  );
  return (
    <Modal title={`Sign-in help for ${m.name}`} description={m.email} onClose={onClose}>
      <ul className="divide-y divide-line">
        {row(KeyRound, "Forgot their password", "Makes a one-time link that lets them choose a new one. You never see it.", "Make reset link", () => setAsk("reset-link"))}
        {m.twoStep && row(ShieldOff, "Lost their phone", "Turns off two-step sign-in, so the password is enough again.", "Turn off two-step", () => setAsk("two-step-off"))}
        {m.signsInWith.length > 0 && row(Unlink, `Has a new ${m.signsInWith.join(" or ")} account`, `Unlinks the old one and signs them out. ${m.signsInWith.join(" or ")} asks who they are the next time.`, "Unlink", () => setAsk("unlink"))}
        {row(LogOut, "Lost or shared a device", "Ends every sign-in they have now, on every device.", "Sign out everywhere", () => void run("sign-out").then((e) => e && toast(e, "warn")))}
      </ul>
      {link && <OneTimeSecret label="Reset link (shown once)" value={link.url} note={link.emailed ? `Also emailed to ${m.email}. It works once, for 24 hours.` : `Give this link to ${m.name} yourself, in person or by school email. It works once, for 24 hours.`} />}
      <p className="mt-3 text-xs text-ink-3">Everything here is written down in Change history, People and sign-ins.</p>
    </Modal>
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
  const [link, setLink] = useState<{ url: string; emailed: string | null } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setLink(null);
    const body: Record<string, unknown> = { role, name, email };
    if (role === "student") Object.assign(body, { grade: Number(grade), teacherId });
    if (role === "teacher") Object.assign(body, { title, subject, room, floor: Number(floor) });
    try {
      const r = await api<{ token: string; emailed: boolean }>("/api/invitations", body);
      if (!r.ok) setError(r.data.error ?? "Couldn't create the invitation.");
      else {
        setLink({ url: `${window.location.origin}/app/invite#token=${r.data.token}`, emailed: r.data.emailed ? email : null });
        setName("");
        setEmail("");
        onDone();
      }
    } catch {
      setError("Couldn't reach the HallTempo server.");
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
              <option value="monitor">Hall monitor</option>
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
              <GradeSelect value={grade} onChange={setGrade} />
            </Field>
            <Field label="Homeroom teacher">
              <HomeroomSelect value={teacherId} onChange={setTeacherId} />
            </Field>
          </div>
        )}
        {role === "teacher" && (
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Title">
              <Select value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 w-full">
                {TITLES.map((t) => (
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
              <FloorSelect value={floor} onChange={setFloor} />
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
      {link && (
        <OneTimeSecret
          label="Invitation link (shown once)"
          value={link.url}
          note={link.emailed ? `Emailed to ${link.emailed}. You can also copy it here. It works once and expires in 7 days.` : "This server isn't set up to send email. Copy this link and send it to the person yourself. It works once and expires in 7 days."}
        />
      )}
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
      setError("Couldn't reach the HallTempo server.");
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
      {key && <OneTimeSecret label="Device key (shown once)" value={key} note="Enter this key in the sensor's settings. HallTempo only stores a fingerprint of it, so it can't be shown again." />}
    </Card>
  );
}
