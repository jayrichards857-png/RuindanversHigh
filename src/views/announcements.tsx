"use client";

import { Megaphone, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Field, Select, TextArea, TextInput, useConfirm, useToast } from "@/components/overlay";
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, cx, type Tone } from "@/components/ui";
import { formatClock, formatRelative, formatShortDay } from "@/lib/format";
import { DESTINATIONS, getDestination } from "@/lib/school";
import type { Announcement } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";

const SEV_TONE: Record<Announcement["severity"], Tone> = { info: "brand", warning: "warn", critical: "crit" };
const AUDIENCE: Record<Announcement["audience"], string> = { everyone: "Everyone", students: "Students", staff: "Staff" };

export function announcementState(a: Announcement, now: number): "active" | "scheduled" | "expired" | "withdrawn" {
  if (a.withdrawnAt) return "withdrawn";
  if (now >= a.expiresAt) return "expired";
  if (a.createdAt > now) return "scheduled";
  return "active";
}

/** Announcements visible to students or staff right now. */
export function ActiveAnnouncements({ audience, compact }: { audience: "students" | "staff"; compact?: boolean }) {
  const { state } = useDemo();
  const now = useNow();
  const list = state.announcements.filter((a) => announcementState(a, now) === "active" && (a.audience === "everyone" || a.audience === audience));
  if (!list.length) {
    if (compact) return null;
    return (
      <Card title="Announcements" icon={Megaphone}>
        <p className="text-sm text-ink-3">No announcements right now.</p>
      </Card>
    );
  }
  return (
    <Card title="Announcements" icon={Megaphone} subtitle={`${list.length} active`}>
      <ul className="space-y-2.5">
        {list.map((a) => (
          <li key={a.id} className={cx("rounded-xl border p-3", a.severity === "critical" ? "border-crit/40 bg-crit-bg/40" : a.severity === "warning" ? "border-warn/50 bg-warn-bg/40" : "border-line bg-canvas/60")}>
            <div className="text-sm font-semibold text-ink">{a.title}</div>
            <p className="mt-0.5 text-[13px] text-ink-2">{a.body}</p>
            <p className="mt-1 text-[11px] text-ink-3">
              {a.createdBy} · until {formatClock(a.expiresAt)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const EXPIRY_OPTIONS = [
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "eod", label: "End of school day" },
];

export function AnnouncementsView() {
  const { state, actions } = useDemo();
  const now = useNow();
  const toast = useToast();
  const confirm = useConfirm();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<Announcement["audience"]>("everyone");
  const [severity, setSeverity] = useState<Announcement["severity"]>("info");
  const [destinationId, setDestinationId] = useState("");
  const [expiry, setExpiry] = useState("60");
  const [filter, setFilter] = useState<"active" | "history">("active");

  const endOfDay = new Date(now).setUTCHours(15, 30, 0, 0);
  const expiresAt = expiry === "eod" ? Math.max(endOfDay, now + 15 * 60_000) : now + Number(expiry) * 60_000;
  const valid = title.trim().length >= 3 && body.trim().length >= 3;
  const active = state.announcements.filter((a) => announcementState(a, now) === "active");
  const history = state.announcements.filter((a) => announcementState(a, now) !== "active");

  const publish = () => {
    if (!valid) return;
    actions.publishAnnouncement({ title: title.trim(), body: body.trim(), audience, severity, destinationId: destinationId || undefined, expiresAt });
    toast("Announcement published");
    setTitle("");
    setBody("");
    setDestinationId("");
  };

  return (
    <>
      <PageHeader title="Announcements" description="Publish short notices to students, staff or everyone. Each one expires automatically and stays in the history." />
      <div className="grid gap-6 xl:grid-cols-[400px_minmax(0,1fr)]">
        <Card title="New announcement" icon={Megaphone}>
          <div className="space-y-4">
            <Field label="Title">
              <TextInput value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="e.g. Second-floor bathroom closed until 11:30" />
            </Field>
            <Field label="Message" hint={`${body.length}/240`}>
              <TextArea rows={3} value={body} onChange={(e) => setBody(e.target.value.slice(0, 240))} placeholder="What should people know or do?" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <Field label="Audience">
                <Select value={audience} onChange={(e) => setAudience(e.target.value as Announcement["audience"])}>
                  <option value="everyone">Everyone</option>
                  <option value="students">Students</option>
                  <option value="staff">Staff</option>
                </Select>
              </Field>
              <Field label="Importance">
                <Select value={severity} onChange={(e) => setSeverity(e.target.value as Announcement["severity"])}>
                  <option value="info">Information</option>
                  <option value="warning">Important</option>
                  <option value="critical">Urgent</option>
                </Select>
              </Field>
              <Field label="Related destination">
                <Select value={destinationId} onChange={(e) => setDestinationId(e.target.value)}>
                  <option value="">None</option>
                  {DESTINATIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Expires after" hint={`Until ${formatClock(expiresAt)}`}>
                <Select value={expiry} onChange={(e) => setExpiry(e.target.value)}>
                  {EXPIRY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button className="w-full" icon={Send} disabled={!valid} onClick={publish}>
              Publish
            </Button>
          </div>
        </Card>

        <div className="min-w-0">
          <div className="mb-4">
            <Segmented
              label="Announcement list"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "active", label: `Active (${active.length})` },
                { value: "history", label: `History (${history.length})` },
              ]}
            />
          </div>
          <Card>
            {(filter === "active" ? active : history).length ? (
              <ul className="space-y-3">
                {(filter === "active" ? active : history).map((a) => {
                  const st = announcementState(a, now);
                  return (
                    <li key={a.id} className="rounded-xl border border-line p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">{a.title}</div>
                          <p className="mt-0.5 text-sm text-ink-2">{a.body}</p>
                        </div>
                        {st === "active" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={Trash2}
                            onClick={async () => {
                              const r = await confirm({ title: "Withdraw this announcement?", body: "It disappears for everyone and moves to the history.", confirmLabel: "Withdraw", tone: "danger" });
                              if (r.ok) {
                                actions.withdrawAnnouncement(a.id);
                                toast("Announcement withdrawn", "info");
                              }
                            }}
                          >
                            Withdraw
                          </Button>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <Badge tone={SEV_TONE[a.severity]}>{a.severity === "info" ? "Information" : a.severity === "warning" ? "Important" : "Urgent"}</Badge>
                        <Badge tone="muted">{AUDIENCE[a.audience]}</Badge>
                        {a.destinationId && <Badge tone="muted">{getDestination(a.destinationId).name}</Badge>}
                        <Badge tone={st === "active" ? "good" : "muted"}>{st[0].toUpperCase() + st.slice(1)}</Badge>
                        <span>
                          {a.createdBy} · {formatShortDay(a.createdAt)} {formatClock(a.createdAt)} ·{" "}
                          {st === "withdrawn" ? `withdrawn by ${a.withdrawnBy} ${formatRelative(a.withdrawnAt!, now)}` : st === "expired" ? `expired ${formatRelative(a.expiresAt, now)}` : `expires ${formatClock(a.expiresAt)}`}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={Megaphone} title={filter === "active" ? "No active announcements" : "No history yet"} body={filter === "active" ? "Publish one with the form." : undefined} />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
