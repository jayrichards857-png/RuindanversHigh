"use client";

/**
 * Friendly, at-a-glance pass board: a greeting and one bright tile per student
 * out of class (initials, destination, live countdown). Tiles open the pass in
 * the inspector, where every staff action is available.
 */
import { CircleAlert, Clock3, Hourglass } from "lucide-react";
import type { ReactNode } from "react";
import { formatTimer } from "@/lib/format";
import { elapsedMs, limitMs } from "@/lib/passes";
import { operationalStatus } from "@/lib/policy";
import { blockAt } from "@/lib/schedule";
import { getDestination, getStudent, getTeacher } from "@/lib/school";
import type { DestinationKind, Pass } from "@/lib/types";
import { useDemo, useNow } from "@/state/demo";
import { useInspector } from "./inspector";
import { PassActions } from "./pass-actions";
import { DestinationIcon } from "./passes";
import { cx } from "./ui";

/** One bright color per kind of destination. White text stays at 4.5:1 or better. */
export const KIND_COLOR: Record<DestinationKind, { bg: string; soft: string; label: string }> = {
  bathroom: { bg: "#2563eb", soft: "#dbe7fe", label: "Bathroom" },
  nurse: { bg: "#c8336a", soft: "#fbe0ea", label: "Nurse" },
  library: { bg: "#0b7d55", soft: "#d9f2e7", label: "Library" },
  office: { bg: "#c2410c", soft: "#fde4d6", label: "Main office" },
  counseling: { bg: "#7036d6", soft: "#ebe1fb", label: "Counseling" },
};
const OVER_COLOR = "#c42a2a";

export function greetingFor(now: number) {
  const h = new Date(now).getUTCHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function Greeting({ name, line, actions, punctuation = "." }: { name?: string; line?: ReactNode; actions?: ReactNode; punctuation?: string }) {
  const now = useNow();
  const block = blockAt(now);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink-3">
          {new Date(now).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" })} · {block.label}
        </p>
        <h1 className="mt-1 font-display text-[28px] font-bold leading-tight tracking-tight text-navy-900 sm:text-[32px]">
          {greetingFor(now)}
          {name ? `, ${name}` : ""}
          {punctuation}
        </h1>
        {line && <p className="mt-1 text-[15px] text-ink-2">{line}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <div className="mb-3 mt-8 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-navy-900">
        {children}
        {count !== undefined && <span className="tabular rounded-full bg-canvas px-2 py-0.5 text-sm font-semibold text-ink-2 ring-1 ring-line">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

export function TileGrid({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx("grid gap-3", wide ? "grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))]" : "grid-cols-[repeat(auto-fill,minmax(150px,1fr))]")}>{children}</div>;
}

function Initials({ first, last, color }: { first: string; last: string; color: string }) {
  return (
    <span aria-hidden className="grid size-14 place-items-center rounded-full bg-white text-lg font-bold shadow-sm ring-4 ring-white/30" style={{ color }}>
      {first[0]}
      {last[0]}
    </span>
  );
}

/** A student who is out of class right now. */
export function PassTile({ pass, showTeacher }: { pass: Pass; showTeacher?: boolean }) {
  const { state } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const student = getStudent(pass.studentId);
  const dest = getDestination(pass.destinationId);
  const st = operationalStatus(pass, now, state.settings);
  const left = limitMs(pass, state.settings) - elapsedMs(pass, now);
  const over = left < 0;
  const flagged = st === "overdue" || st === "unresolved";
  const color = flagged ? OVER_COLOR : KIND_COLOR[dest.kind].bg;
  const label = `${student.firstName} ${student.lastName}, ${dest.shortName}, ${over ? `${formatTimer(-left)} over time` : `${formatTimer(left)} left`}`;
  return (
    <button
      type="button"
      onClick={() => inspector.open({ kind: "pass", id: pass.id })}
      aria-label={`${label}. Open pass`}
      className="group relative flex min-w-0 flex-col items-center overflow-hidden rounded-2xl text-center text-white shadow-[0_2px_6px_rgba(16,37,79,0.12)] transition-transform hover:-translate-y-0.5 hover:shadow-[0_6px_16px_rgba(16,37,79,0.18)] focus-visible:outline-offset-2"
      style={{ background: color }}
    >
      {(st === "approaching" || flagged || pass.urgent) && (
        <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-white shadow-sm" title={flagged ? "Over time" : pass.urgent ? "Urgent pass" : "Almost out of time"}>
          {flagged ? <CircleAlert className="size-4" style={{ color: OVER_COLOR }} aria-hidden /> : pass.urgent ? <CircleAlert className="size-4 text-crit-ink" aria-hidden /> : <Hourglass className="size-3.5 text-warn-ink" aria-hidden />}
        </span>
      )}
      <div className="flex w-full flex-col items-center px-3 pb-3 pt-4">
        <Initials first={student.firstName} last={student.lastName} color={color} />
        <div className="mt-2.5 w-full truncate text-[15px] font-bold leading-tight">
          {student.firstName} {student.lastName}
        </div>
        <div className="mt-0.5 flex w-full items-center justify-center gap-1 truncate text-[13px] font-medium text-white/90">
          <DestinationIcon id={dest.id} className="size-3.5 shrink-0" />
          <span className="truncate">{dest.shortName}</span>
        </div>
        {showTeacher && <div className="mt-0.5 w-full truncate text-[11px] text-white/80">from {getTeacher(pass.teacherId).room}</div>}
      </div>
      <div className="tabular flex w-full items-center justify-center gap-1.5 bg-black/20 py-2 text-[15px] font-bold">
        <Clock3 className="size-3.5" aria-hidden />
        {over ? (
          <>
            {formatTimer(-left)} <span className="text-[12px] font-semibold">over time</span>
          </>
        ) : (
          <>
            {formatTimer(left)} <span className="text-[12px] font-semibold text-white/90">left</span>
          </>
        )}
      </div>
    </button>
  );
}

/** A request waiting for a decision, or a return waiting for confirmation. */
/** Short teacher-facing label for why an automatic approval did not happen. */
export function autoNoteShort(note: string) {
  if (/full right now/.test(note)) return "Bathroom full: your decision";
  if (/accuracy|sensor data|No occupancy reading/.test(note)) return "Sensor unsure: your decision";
  if (/turned off/.test(note)) return "Auto-approval off";
  if (/limit/.test(note)) return "Pass limit reached";
  return "Needs your decision";
}

export function RequestTile({ pass, showTeacher }: { pass: Pass; showTeacher?: boolean }) {
  const now = useNow();
  const inspector = useInspector();
  const student = getStudent(pass.studentId);
  const dest = getDestination(pass.destinationId);
  const c = KIND_COLOR[dest.kind];
  const waiting = Math.max(0, Math.floor((now - pass.requestedAt) / 1000));
  const returned = pass.status === "returned";
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border-2 bg-white p-3 shadow-[0_1px_3px_rgba(16,37,79,0.08)]" style={{ borderColor: c.bg }}>
      <button type="button" onClick={() => inspector.open({ kind: "pass", id: pass.id })} className="flex min-w-0 items-center gap-3 rounded-xl text-left hover:bg-canvas/70" aria-label={`Open ${student.firstName} ${student.lastName}'s ${returned ? "pass" : "request"}`}>
        <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full text-base font-bold" style={{ background: c.soft, color: c.bg }}>
          {student.firstName[0]}
          {student.lastName[0]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold text-ink">
            {student.firstName} {student.lastName}
          </span>
          <span className="flex items-center gap-1 truncate text-[13px] font-medium" style={{ color: c.bg }}>
            <DestinationIcon id={dest.id} className="size-3.5 shrink-0" />
            {returned ? `Back from ${dest.shortName}` : dest.shortName}
            {pass.urgent && <span className="ml-1 rounded-full bg-crit-bg px-1.5 text-[11px] font-bold text-crit-ink">Urgent</span>}
          </span>
          <span className="block truncate text-xs text-ink-3">{returned ? "Confirm when you see them in class" : pass.reason}</span>
          {!returned && pass.autoNote && (
            <span className="mt-0.5 block truncate text-xs font-semibold text-warn-ink" title={pass.autoNote}>
              {autoNoteShort(pass.autoNote)}
            </span>
          )}
          <span className="tabular block truncate text-xs text-ink-3">
            {returned ? "Self-reported return" : `Waiting ${formatTimer(waiting * 1000)}`}
            {showTeacher && ` · ${getTeacher(pass.teacherId).room}`}
          </span>
        </span>
      </button>
      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3 [&>*:last-child]:ml-auto">
        <PassActions pass={pass} />
      </div>
    </div>
  );
}

export function EmptyBoard({ icon: Icon, title, body }: { icon: typeof Clock3; title: string; body?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-dashed border-line-strong bg-white/70 p-5">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-canvas text-ink-3">
        <Icon className="size-5" aria-hidden />
      </span>
      <div>
        <div className="font-semibold text-ink">{title}</div>
        {body && <div className="text-[13px] text-ink-3">{body}</div>}
      </div>
    </div>
  );
}

export function KindFilter({ value, onChange, counts }: { value: DestinationKind | "all"; onChange: (v: DestinationKind | "all") => void; counts: Partial<Record<DestinationKind | "all", number>> }) {
  const kinds: (DestinationKind | "all")[] = ["all", "bathroom", "nurse", "library", "office", "counseling"];
  return (
    <div role="radiogroup" aria-label="Filter by destination" className="scroll-thin -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {kinds.map((k) => {
        const active = value === k;
        const color = k === "all" ? "#10254f" : KIND_COLOR[k].bg;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(k)}
            className={cx("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors", active ? "text-white" : "border-line bg-white text-ink-2 hover:text-ink")}
            style={active ? { background: color, borderColor: color } : undefined}
          >
            {k !== "all" && !active && <span className="size-2.5 rounded-full" style={{ background: color }} aria-hidden />}
            {k === "all" ? "Everyone" : KIND_COLOR[k].label}
            <span className={cx("tabular text-xs", active ? "text-white/85" : "text-ink-3")}>{counts[k] ?? 0}</span>
          </button>
        );
      })}
    </div>
  );
}
