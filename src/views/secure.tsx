"use client";

import { Info, Siren, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AreaRow, STATUS_LOOK, STATUS_ORDER } from "@/components/area-status";
import { Field, Modal, TextInput } from "@/components/overlay";
import { Button, Card, EmptyState, PageHeader, cx } from "@/components/ui";
import { AREA_STATUS, whyNotCheck, type AreaStatus } from "@/lib/areas";
import { sortFloors } from "@/lib/building";
import { formatClock } from "@/lib/format";
import { BUILDINGS, FLOORS, FLOOR_LABEL, getDestination, getTeacher, studentName } from "@/lib/school";
import { useAreas, useDemo, useNow } from "@/state/demo";

/**
 * Emergency Secure Mode. It pauses routine passes and puts everything RealPass
 * knows about each place on one screen. It decides nothing, calls nobody and
 * never says that a place is safe.
 */
export function SecureView() {
  const { state } = useDemo();
  const areas = useAreas();
  const now = useNow();
  const [only, setOnly] = useState<AreaStatus | null>(null);
  const [asking, setAsking] = useState<"start" | "end" | null>(null);
  const secure = state.secure;
  const admin = state.role === "admin";
  const why = whyNotCheck(state, state.role);
  const counts = useMemo(() => Object.fromEntries(STATUS_ORDER.map((s) => [s, areas.filter((a) => a.status === s).length])) as Record<AreaStatus, number>, [areas]);
  const out = state.passes.filter((p) => p.status === "active" && p.studentId).sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  const shown = only ? areas.filter((a) => a.status === only) : areas;

  return (
    <>
      <PageHeader
        title="Emergency Secure Mode"
        description={secure ? `${secure.drill ? "Drill. " : ""}On since ${formatClock(secure.since)}, started by ${secure.by}.${secure.note ? ` ${secure.note}` : ""}` : "Off. An administrator can start it. It pauses routine passes and shows what is known about every area."}
        actions={
          admin &&
          (secure ? (
            <Button variant="secondary" size="lg" onClick={() => setAsking("end")}>
              End Secure Mode
            </Button>
          ) : (
            <Button variant="danger" size="lg" icon={Siren} onClick={() => setAsking("start")}>
              Start Secure Mode
            </Button>
          ))
        }
      />

      <div role="note" className="mb-5 flex gap-3 rounded-2xl border border-line-strong bg-white p-4 text-sm text-ink-2">
        <Info className="mt-0.5 size-5 shrink-0 text-ink-3" aria-hidden />
        <div className="space-y-1">
          <p>
            <strong className="text-ink">Follow your school&apos;s emergency plan, and call 911 in an emergency.</strong> RealPass doesn&apos;t call anyone, lock doors or decide anything. It can&apos;t tell you that a place, or the school, is safe.
          </p>
          <p>Don&apos;t go anywhere that may be dangerous to check it for this screen.</p>
        </div>
      </div>

      <section aria-labelledby="areas-h">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="areas-h" className="font-display text-lg font-semibold text-ink">
              What is known about each area
            </h2>
            <p className="text-[13px] text-ink-3">When nothing is noticed, the answer is &ldquo;unknown&rdquo;, never &ldquo;empty&rdquo;.</p>
          </div>
        </div>
        <div role="group" aria-label="Show only" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {STATUS_ORDER.map((s) => {
            const look = STATUS_LOOK[s];
            return (
              <button
                key={s}
                type="button"
                aria-pressed={only === s}
                onClick={() => setOnly(only === s ? null : s)}
                className={cx("flex min-w-0 flex-col rounded-xl border bg-white p-3 text-left transition-colors", only === s ? "border-brand-600 ring-2 ring-brand-600/20" : "border-line hover:border-brand-300")}
              >
                <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <look.icon className="size-4 shrink-0 text-ink-3" aria-hidden />
                  {AREA_STATUS[s].label}
                </span>
                <span className="tabular mt-1 font-display text-2xl font-bold text-ink">{counts[s]}</span>
                <span className="mt-0.5 text-xs text-ink-3">{AREA_STATUS[s].means}</span>
              </button>
            );
          })}
        </div>
        {why && <p className="mb-3 rounded-xl bg-canvas px-3 py-2 text-[13px] text-ink-2">{why}</p>}
        <div className="space-y-6">
          {sortFloors(FLOORS, BUILDINGS).map((f) => {
            const here = shown.filter((a) => a.floor === f.number).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
            if (!here.length) return null;
            return (
              <section key={f.number} aria-label={FLOOR_LABEL[f.number]}>
                <h3 className="mb-2 text-sm font-semibold text-ink">{FLOOR_LABEL[f.number]}</h3>
                <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {here.map((a) => (
                    <AreaRow key={a.id} area={a} />
                  ))}
                </ul>
              </section>
            );
          })}
          {!shown.length && <EmptyState icon={Info} title={areas.length ? "No area has this answer right now" : "No areas are set up"} body={areas.length ? undefined : "An administrator can add areas under Building."} />}
        </div>
      </section>

      <Card className="mt-8" title={`Students with an open pass (${out.length})`} icon={Users} subtitle="A pass says where a student was going, not where they are now.">
        {out.length ? (
          <ul className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
            {out.map((p) => (
              <li key={p.id} className="border-b border-line py-2 text-sm">
                <span className="font-semibold text-ink">{studentName(p.studentId)}</span>
                <span className="block text-[13px] text-ink-3">
                  To {getDestination(p.destinationId).name} · from {getTeacher(p.teacherId)?.room ?? "class"} · {Math.max(1, Math.round((now - (p.startedAt ?? now)) / 60_000))} min ago
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">Nobody has an open pass. A student can still be out of class without one.</p>
        )}
      </Card>
      {asking === "start" && <StartDialog onClose={() => setAsking(null)} />}
      {asking === "end" && <EndDialog onClose={() => setAsking(null)} />}
    </>
  );
}

/** Closes when the server says it happened. Until then, nobody else knows. */
function useWaiting(done: boolean, onClose: () => void) {
  const [since, setSince] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (since !== null && done) onClose();
  }, [since, done, onClose]);
  useEffect(() => {
    if (since === null) return;
    const id = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(id);
  }, [since]);
  return { waiting: since !== null && !slow, slow, start: () => (setSlow(false), setSince(Date.now())) };
}

const NotYet = () => (
  <p role="alert" className="mt-4 rounded-xl bg-crit-bg px-3 py-2 text-sm text-crit-ink">
    <strong>RealPass hasn&apos;t confirmed this. Other screens may not show it.</strong> Don&apos;t wait for it: use your school&apos;s emergency plan. You can press the button again.
  </p>
);

function StartDialog({ onClose }: { onClose: () => void }) {
  const { state, actions } = useDemo();
  const [drill, setDrill] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const w = useWaiting(Boolean(state.secure), onClose);
  return (
    <Modal title="Start Emergency Secure Mode?" description="Everyone at the school sees it on their screen right away." onClose={onClose} role="alertdialog">
      <fieldset>
        <legend className="mb-2 text-[13px] font-semibold text-ink">Is this a drill?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {([false, true] as const).map((d) => (
            <label key={String(d)} className={cx("flex cursor-pointer items-start gap-2.5 rounded-xl border p-3", drill === d ? "border-brand-600 ring-2 ring-brand-600/20" : "border-line")}>
              <input type="radio" name="drill" className="mt-0.5 size-4" checked={drill === d} onChange={() => setDrill(d)} />
              <span>
                <span className="block text-sm font-semibold text-ink">{d ? "A drill" : "A real emergency"}</span>
                <span className="block text-[13px] text-ink-3">{d ? "Everything works the same. Every screen says DRILL." : "Call 911 first if anyone is in danger."}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-ink-2">
        <li>New routine passes and automatic approval stop. A teacher decides about urgent requests.</li>
        <li>Open passes stay open. RealPass doesn&apos;t call students back.</li>
        <li>RealPass doesn&apos;t call 911, lock doors or tell anyone outside the school.</li>
      </ul>
      <Field label="Note for staff (optional)" className="mt-4" hint="Students don't see it.">
        <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {w.slow && <NotYet />}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          icon={Siren}
          className="bg-crit-ink hover:bg-crit"
          disabled={drill === null || w.waiting}
          onClick={() => {
            w.start();
            actions.startSecureMode(drill!, note.trim() || undefined);
          }}
        >
          {w.waiting ? "Starting…" : drill ? "Start the drill" : "Start Secure Mode"}
        </Button>
      </div>
    </Modal>
  );
}

function EndDialog({ onClose }: { onClose: () => void }) {
  const { state, actions } = useDemo();
  const [note, setNote] = useState("");
  const w = useWaiting(!state.secure, onClose);
  return (
    <Modal title="End Emergency Secure Mode?" description="Routine passes work again right away. This is your decision, not RealPass's: end it only when the people in charge of the emergency say so." onClose={onClose} role="alertdialog">
      <Field label="Note (optional)" hint="Saved in the change history.">
        <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {w.slow && <NotYet />}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Keep it on
        </Button>
        <Button
          disabled={w.waiting}
          onClick={() => {
            w.start();
            actions.endSecureMode(note.trim() || undefined);
          }}
        >
          {w.waiting ? "Ending…" : "End Secure Mode"}
        </Button>
      </div>
    </Modal>
  );
}
