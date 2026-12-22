"use client";

/**
 * A simulated doorway sensor, drawn from above: a wall, a door opening and two
 * light beams across it. Which beam is broken first tells the direction. That
 * is all such a sensor can do. It has no lens, no picture and nobody in it,
 * and this drawing has none either.
 */
import { GENDER_LABEL, getDestination } from "@/lib/school";
import type { CountEvent, FacilityId } from "@/lib/types";
import { cx } from "./ui";

export const doorLabel = (id: FacilityId) => {
  const d = getDestination(id);
  return d.gender ? GENDER_LABEL[d.gender] : d.shortName;
};

const LIT_MS = 2500;

export function DoorwaySensor({ id, events, now, running }: { id: FacilityId; events: CountEvent[]; now: number; running: boolean }) {
  const last = running ? events.find((e) => e.direction !== "correction" && e.at <= now + 500 && now - e.at < LIT_MS) : undefined;
  const beam = !running ? "var(--color-line-strong)" : last ? (last.direction === "entry" ? "var(--color-brand-600)" : "#d97706") : "var(--color-brand-600)";
  const label = `Doorway sensor at ${getDestination(id).name}, seen from above: ${!running ? "paused" : last ? (last.direction === "entry" ? "someone just went in" : "someone just came out") : "nobody crossing"}. Simulated.`;
  return (
    <svg viewBox="0 0 120 64" className="block h-auto w-20 shrink-0 sm:w-[120px]" role="img" aria-label={label}>
      {/* Hallway below, private side above: nothing is drawn there because nothing is known about it. */}
      <rect x="0" y="0" width="120" height="26" fill="var(--color-canvas)" />
      <text x="60" y="15" textAnchor="middle" fontSize="7.5" fontWeight="600" fill="var(--color-ink-3)">
        not monitored
      </text>
      <rect x="0" y="26" width="34" height="8" fill="#6b7280" />
      <rect x="86" y="26" width="34" height="8" fill="#6b7280" />
      <rect x="31" y="24" width="5" height="12" rx="1" fill="#111827" />
      <rect x="84" y="24" width="5" height="12" rx="1" fill="#111827" />
      {[27.5, 32.5].map((y) => (
        <line key={y} x1="36" x2="84" y1={y} y2={y} stroke={beam} strokeWidth={last ? 2 : 1.25} strokeDasharray={running ? undefined : "3 3"} opacity={running ? 0.9 : 0.6} />
      ))}
      {last && (
        <g className="motion-safe:animate-pulse" fill="none" stroke={beam} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          {last.direction === "entry" ? <path d="M60 54V41m-5 5 5-5 5 5" /> : <path d="M60 41v13m-5-5 5 5 5-5" />}
        </g>
      )}
      <text x="6" y="58" fontSize="7.5" fill="var(--color-ink-3)">
        hallway
      </text>
    </svg>
  );
}

/** One line: the drawing, the name, and what it counted. */
export function DoorwayRow({ id, events, now, running, entries, exits }: { id: FacilityId; events: CountEvent[]; now: number; running: boolean; entries: number; exits: number }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <DoorwaySensor id={id} events={events} now={now} running={running} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-ink">{doorLabel(id)}</div>
        <div className="text-xs text-ink-3">Two light beams, no camera</div>
      </div>
      <dl className="flex gap-3 text-right">
        {[
          ["In", entries],
          ["Out", exits],
        ].map(([k, v]) => (
          <div key={k}>
            <dd className={cx("tabular text-sm font-semibold text-ink")}>{v}</dd>
            <dt className="text-[11px] text-ink-3">{k}</dt>
          </div>
        ))}
      </dl>
    </li>
  );
}
