"use client";

import { CircleCheck, Clock3, Megaphone, Send, Users } from "lucide-react";
import { useState } from "react";
import { EmptyBoard, Greeting, SectionTitle } from "@/components/board";
import { Field, Modal, Select, TextArea, TextInput, useToast } from "@/components/overlay";
import { PassCheck } from "@/components/pass-check";
import { DestinationIcon } from "@/components/passes";
import { Badge, Button, Card, cx } from "@/components/ui";
import { formatClock, formatRelative } from "@/lib/format";
import { elapsedMs, limitMs } from "@/lib/passes";
import { REPORT_KINDS, REPORT_KIND_IDS, reportPlaces, type ReportKind } from "@/lib/reports";
import { PERSONA, getDestination, getTeacher, studentName } from "@/lib/school";
import type { AlertStatus, Pass } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";

const MIN = 60_000;
const STATUS: Record<AlertStatus, { text: string; tone: "warn" | "brand" | "good" }> = {
  open: { text: "Sent", tone: "warn" },
  acknowledged: { text: "Seen by the office", tone: "brand" },
  resolved: { text: "Handled", tone: "good" },
};

/**
 * The hall monitor's one screen: check a pass, see who is out, tell the
 * office. They can't approve passes or see reasons, accommodations or history.
 */
export function MonitorView() {
  const { state } = useDemo();
  const now = useNow();
  const [find, setFind] = useState("");
  const [report, setReport] = useState<{ pass?: Pass } | null>(null);
  const out = state.passes.filter((p) => p.status === "active").sort((a, b) => limitMs(a, state.settings) - elapsedMs(a, now) - (limitMs(b, state.settings) - elapsedMs(b, now)));
  const q = find.trim().toLowerCase();
  const shown = q ? out.filter((p) => studentName(p.studentId).toLowerCase().includes(q)) : out;
  const mine = state.alerts.filter((a) => a.type === "staff-report").slice(0, 8);

  return (
    <>
      <Greeting
        name={PERSONA.monitor?.name}
        line={`${out.length} ${out.length === 1 ? "student is" : "students are"} out on a pass right now`}
        actions={
          <Button icon={Megaphone} onClick={() => setReport({})}>
            Report something
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Card title="Check a pass" subtitle="Ask the student to open their pass and read you the 4-digit code.">
            <PassCheck />
          </Card>
          {mine.length > 0 && (
            <Card title="Your reports" icon={Send}>
              <ul className="divide-y divide-line">
                {mine.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-ink">{a.title}</div>
                      <div className="text-xs text-ink-3">
                        {formatClock(a.createdAt)} · {formatRelative(a.createdAt, now)}
                      </div>
                    </div>
                    <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].text}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <section aria-label="Students out now">
          <SectionTitle count={out.length}>Out right now</SectionTitle>
          {out.length > 5 && <TextInput aria-label="Find a student who is out" placeholder="Find a name" value={find} onChange={(e) => setFind(e.target.value)} className="mb-3 h-11" />}
          {shown.length ? (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-white">
              {shown.map((p) => (
                <OutRow key={p.id} pass={p} now={now} left={limitMs(p, state.settings) - elapsedMs(p, now)} onReport={() => setReport({ pass: p })} />
              ))}
            </ul>
          ) : (
            <EmptyBoard icon={Users} title={q ? "Nobody with that name is out on a pass" : "No one is out on a pass"} body={q ? "Check the spelling, or check the code on their pass." : "When a pass starts, the student shows up here."} />
          )}
          <p className="mt-3 text-xs text-ink-3">A pass running long doesn&apos;t tell you where a student is or that they did anything wrong. Their teacher is already asked to check.</p>
        </section>
      </div>
      {report && <ReportDialog pass={report.pass} onClose={() => setReport(null)} />}
    </>
  );
}

function OutRow({ pass: p, now, left, onReport }: { pass: Pass; now: number; left: number; onReport: () => void }) {
  const over = left < 0;
  const mins = Math.max(1, Math.ceil(Math.abs(left) / MIN));
  return (
    <li className="flex items-center gap-3 px-3 py-3 sm:px-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-canvas text-ink-2">
        <DestinationIcon id={p.destinationId} className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold text-ink">{studentName(p.studentId)}</div>
        <div className="truncate text-[13px] text-ink-3">
          {getDestination(p.destinationId).name} · from {getTeacher(p.teacherId)?.room ?? "class"} · since {formatClock(p.startedAt ?? now)}
        </div>
      </div>
      <span className={cx("tabular inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold", over ? "text-warn-ink" : "text-good-ink")}>
        {over ? <Clock3 className="size-4" aria-hidden /> : <CircleCheck className="size-4" aria-hidden />}
        {mins} min {over ? "over" : "left"}
      </span>
      <Button size="sm" variant="ghost" aria-label={`Report something about ${studentName(p.studentId)}'s pass`} onClick={onReport}>
        Report
      </Button>
    </li>
  );
}

function ReportDialog({ pass, onClose }: { pass?: Pass; onClose: () => void }) {
  const { actions } = useDemo();
  const toast = useToast();
  const [kind, setKind] = useState<ReportKind>(pass ? "pass" : "crowd");
  const [placeId, setPlace] = useState(pass?.destinationId ?? "hall-1");
  const [note, setNote] = useState("");
  return (
    <Modal title="Tell the office" description={pass ? `About ${studentName(pass.studentId)}'s ${getDestination(pass.destinationId).name.toLowerCase()} pass.` : "Goes straight to the administrators' alerts."} onClose={onClose} size="sm">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          actions.report({ kind, placeId, note: note.trim() || undefined, passId: pass?.id });
          toast("Sent to the office");
          onClose();
        }}
      >
        <p className="rounded-xl bg-crit-bg px-3 py-2 text-[13px] text-crit-ink">
          <strong>Emergency?</strong> Call 911 or use your school&apos;s emergency procedure first. Nobody may be looking at this screen.
        </p>
        <Field label="What is it?">
          <Select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)} className="h-11 w-full">
            {REPORT_KIND_IDS.map((k) => (
              <option key={k} value={k}>
                {REPORT_KINDS[k].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Where?">
          <Select value={placeId} onChange={(e) => setPlace(e.target.value)} className="h-11 w-full">
            {reportPlaces().map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={kind === "other" ? "What did you see?" : "Anything to add? (optional)"} hint="Write what you saw, not what you think it means.">
          <TextArea required={kind === "other"} maxLength={300} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon={Send}>
            Send
          </Button>
        </div>
      </form>
    </Modal>
  );
}
