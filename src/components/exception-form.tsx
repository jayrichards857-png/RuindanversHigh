"use client";

import { useState } from "react";
import { EXCEPTION_META } from "@/lib/policy";
import { currentStudents, PERSONA, getStudent } from "@/lib/school";
import type { ExceptionKind } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useNow } from "@/state/demo";
import { Field, Modal, Select, TextArea, TextInput, useToast } from "./overlay";
import { Button } from "./ui";

const DAY = 24 * 60 * 60_000;

function toDateInput(ms: number) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function fromDateInput(v: string, endOfDay = false): number | undefined {
  if (!v) return undefined;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, endOfDay ? 23 : 0, endOfDay ? 59 : 0));
  return dt.getTime();
}

/**
 * Create an individual override. Teachers create temporary (today-only) exceptions
 * for their own class; administrators can set any dates.
 */
export function ExceptionForm({ studentId, onClose }: { studentId?: string; onClose: () => void }) {
  const { actions } = useDemo();
  const now = useNow();
  const caps = useCapabilities();
  const toast = useToast();
  const teacherMode = caps.role === "teacher";
  const options = currentStudents().filter((s) => !teacherMode || s.teacherId === PERSONA.teacherId);
  const [sid, setSid] = useState(studentId ?? options[0].id);
  const [kind, setKind] = useState<ExceptionKind>(teacherMode ? "extended-time" : "accommodation");
  const [extra, setExtra] = useState(5);
  const [daily, setDaily] = useState(3);
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(toDateInput(now));
  const [until, setUntil] = useState(toDateInput(teacherMode ? now : now + 30 * DAY));
  const [review, setReview] = useState(teacherMode ? "" : toDateInput(now + 14 * DAY));
  const kinds: ExceptionKind[] = teacherMode ? ["extended-time", "limit-exempt", "auto-approve"] : ["accommodation", "extended-time", "limit-exempt", "auto-approve", "daily-limit"];
  const effectiveFrom = fromDateInput(from) ?? now;
  const expiresAt = fromDateInput(until, true);
  const invalid = !reason.trim() || (expiresAt !== undefined && expiresAt <= effectiveFrom);

  const submit = () => {
    if (invalid) return;
    actions.addException({
      studentId: sid,
      kind,
      extraMinutes: kind === "extended-time" || kind === "accommodation" ? extra : undefined,
      dailyLimit: kind === "daily-limit" ? daily : undefined,
      reason: reason.trim(),
      effectiveFrom: Math.min(effectiveFrom, now),
      expiresAt,
      reviewAt: fromDateInput(review),
    });
    const s = getStudent(sid);
    toast(`${EXCEPTION_META[kind].label} added for ${s.firstName} ${s.lastName}`);
    onClose();
  };

  return (
    <Modal title={teacherMode ? "Temporary exception" : "New student exception"} description="Student exceptions change the rules for one student only. Every change is recorded in the change history." onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Student">
          <Select value={sid} onChange={(e) => setSid(e.target.value)} disabled={!!studentId}>
            {options.map((s) => (
              <option key={s.id} value={s.id}>
                {s.firstName} {s.lastName} · Grade {s.grade}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type" hint={EXCEPTION_META[kind].description}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as ExceptionKind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {EXCEPTION_META[k].label}
              </option>
            ))}
          </Select>
        </Field>
        {(kind === "extended-time" || kind === "accommodation") && (
          <Field label="Extra minutes per pass">
            <TextInput type="number" min={0} max={30} value={extra} onChange={(e) => setExtra(Math.max(0, Math.min(30, Number(e.target.value) || 0)))} />
          </Field>
        )}
        {kind === "daily-limit" && (
          <Field label="Routine passes per day" hint="Never applies to urgent requests or accommodations.">
            <TextInput type="number" min={1} max={12} value={daily} onChange={(e) => setDaily(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} />
          </Field>
        )}
        <Field label="Effective from">
          <TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} disabled={teacherMode} />
        </Field>
        <Field label="Expires" hint={teacherMode ? "Teacher exceptions last for today only." : "Leave empty for no end date."}>
          <TextInput type="date" value={until} onChange={(e) => setUntil(e.target.value)} disabled={teacherMode} />
        </Field>
        {!teacherMode && (
          <Field label="Review by">
            <TextInput type="date" value={review} onChange={(e) => setReview(e.target.value)} />
          </Field>
        )}
        <Field label="Reason" className="sm:col-span-2" hint="Keep it factual. Do not record medical details here.">
          <TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} placeholder={teacherMode ? "e.g. Returning from the nurse, needs extra time today" : "e.g. 504 plan on file (reference #)"} />
        </Field>
      </div>
      {expiresAt !== undefined && expiresAt <= effectiveFrom && <p className="mt-3 text-[13px] text-crit-ink">The expiry date must be after the start date.</p>}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={invalid} onClick={submit}>
          Save exception
        </Button>
      </div>
    </Modal>
  );
}
