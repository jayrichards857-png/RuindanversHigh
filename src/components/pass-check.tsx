"use client";

import { CircleCheck, CircleHelp, CircleSlash } from "lucide-react";
import { useState } from "react";
import { formatClock } from "@/lib/format";
import { elapsedMs, limitMs, passCode } from "@/lib/passes";
import { getDestination, studentName } from "@/lib/school";
import type { Pass, Settings } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";
import { Field, Modal, TextInput } from "./overlay";
import { Button } from "./ui";

const MIN = 60_000;

/**
 * Staff type the 4-digit code shown on a student's digital pass. The answer comes
 * only from pass records. A code that isn't found is something to follow up on
 * calmly: it is not proof of misconduct.
 */
export function PassCheckDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Check a pass code" description="Ask the student to open their pass and read you the 4-digit code at the bottom." onClose={onClose} size="sm">
      <PassCheck />
    </Modal>
  );
}

export function PassCheck() {
  const { state } = useDemo();
  const now = useNow();
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState<string | null>(null);
  const today = new Date(now).setUTCHours(0, 0, 0, 0);
  const matches = checked ? state.passes.filter((p) => p.startedAt && p.startedAt >= today && passCode(p) === checked) : [];
  const active = matches.find((p) => p.status === "active");
  const ended = matches.filter((p) => p.status !== "active").sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];

  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setChecked(code.trim());
        }}
      >
        <Field label="Pass code" className="flex-1">
          <TextInput
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            pattern="[0-9]{4}"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, ""));
              setChecked(null);
            }}
            placeholder="1234"
            className="tabular text-lg tracking-widest"
          />
        </Field>
        <Button type="submit" disabled={code.length !== 4}>
          Check
        </Button>
      </form>
      <div aria-live="polite" className="mt-4">
        {checked && active && <Result pass={active} now={now} settings={state.settings} />}
        {checked && !active && ended && (
          <div className="flex gap-3 rounded-xl border border-warn/60 bg-warn-bg p-3 text-[13px] text-warn-ink">
            <CircleSlash className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <div className="font-semibold">This pass has ended</div>
              <p className="mt-0.5">
                {studentName(ended.studentId)}&apos;s {getDestination(ended.destinationId).name.toLowerCase()} pass ended at {formatClock(ended.endedAt ?? now)}. They may be on their way back.
              </p>
            </div>
          </div>
        )}
        {checked && !active && !ended && (
          <div className="flex gap-3 rounded-xl border border-line bg-canvas p-3 text-[13px] text-ink-2">
            <CircleHelp className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
            <div>
              <div className="font-semibold text-ink">No pass with this code today</div>
              <p className="mt-0.5">Check the code was read correctly, or ask the student which teacher sent them. A missing code is something to follow up on, not proof that a student did anything wrong.</p>
            </div>
          </div>
        )}
      </div>
      <p className="mt-4 text-xs text-ink-3">Answers come from pass records only. Anonymous hallway counts can&apos;t confirm or identify anyone.</p>
    </>
  );
}

function Result({ pass, now, settings }: { pass: Pass; now: number; settings: Settings }) {
  const left = Math.ceil((limitMs(pass, settings) - elapsedMs(pass, now)) / MIN);
  return (
    <div className="flex gap-3 rounded-xl border border-good/40 bg-good-bg p-3 text-[13px] text-good-ink">
      <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div>
        <div className="font-semibold">Valid pass</div>
        <p className="mt-0.5">
          {studentName(pass.studentId)} · {getDestination(pass.destinationId).name} · started {formatClock(pass.startedAt!)} ·{" "}
          {left >= 0 ? `${left} min left` : `${-left} min over the limit`}
        </p>
      </div>
    </div>
  );
}
