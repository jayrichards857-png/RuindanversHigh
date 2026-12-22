"use client";

import { CircleHelp, TriangleAlert, UserCheck, Users, VideoOff, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { AREA_STATUS, CHECK_LASTS_MS, kindLabel, whyNotCheck, type AreaStatus, type AreaView } from "@/lib/areas";
import { formatClock } from "@/lib/format";
import { useDemo, useNow } from "@/state/demo";
import { Modal } from "./overlay";
import { Button, cx } from "./ui";

/**
 * The five answers. None of them is green: green reads as "safe", and
 * RealPass never says that about a place.
 */
export const STATUS_LOOK: Record<AreaStatus, { icon: LucideIcon; badge: string; edge: string }> = {
  occupied: { icon: Users, badge: "bg-navy-800 text-white border-navy-800", edge: "border-l-navy-800" },
  unreliable: { icon: TriangleAlert, badge: "bg-warn-bg text-warn-ink border-warn/50", edge: "border-l-warn" },
  unavailable: { icon: VideoOff, badge: "bg-crit-bg text-crit-ink border-crit/30", edge: "border-l-crit" },
  unknown: { icon: CircleHelp, badge: "bg-canvas text-ink-2 border-line-strong", edge: "border-l-line-strong" },
  "verified-empty": { icon: UserCheck, badge: "bg-white text-brand-700 border-brand-300", edge: "border-l-brand-300" },
};
/** Where someone may be comes first. */
export const STATUS_ORDER: AreaStatus[] = ["occupied", "unreliable", "unavailable", "unknown", "verified-empty"];

export function AreaBadge({ status }: { status: AreaStatus }) {
  const look = STATUS_LOOK[status];
  return (
    <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold", look.badge)} title={AREA_STATUS[status].means}>
      <look.icon className="size-3.5" aria-hidden />
      {AREA_STATUS[status].label}
    </span>
  );
}

/** One place: the answer, what it is based on, and what a person can add. */
export function AreaRow({ area: a }: { area: AreaView }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const [asking, setAsking] = useState(false);
  const why = whyNotCheck(state, state.role);
  // The screen's clock ticks once a second, so it can be a moment behind the server's: never more than the full time.
  const left = a.check ? Math.min(CHECK_LASTS_MS / 60_000, Math.max(1, Math.ceil((a.check.until - now) / 60_000))) : 0;
  return (
    <li className={cx("rounded-xl border border-l-4 border-line bg-white p-3", STATUS_LOOK[a.status].edge)} data-area={a.id} data-status={a.status}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink">{a.name}</div>
          <div className="text-xs text-ink-3">{kindLabel(a.kind)}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {a.crowded && <span className="rounded-full border border-warn/50 bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn-ink">Crowded</span>}
          <AreaBadge status={a.status} />
        </div>
      </div>
      <p className="mt-1.5 text-[13px] text-ink-2">{a.basis}</p>
      {a.check && <p className="tabular mt-0.5 text-xs font-medium text-ink-2">Counts for {left} more {left === 1 ? "minute" : "minutes"}, or until something is noticed there.</p>}
      {a.oldCheck && (
        <p className="mt-0.5 text-xs text-ink-3">
          {a.oldCheck.by} checked at {formatClock(a.oldCheck.at)}. That no longer counts: {a.oldCheck.why.charAt(0).toLowerCase() + a.oldCheck.why.slice(1)}.
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {!why && (
          <Button size="sm" variant="secondary" icon={UserCheck} disabled={a.inView} title={a.inView ? "Someone is noticed there right now" : undefined} aria-label={`I looked in ${a.name}: nobody there`} onClick={() => setAsking(true)}>
            I looked: nobody
          </Button>
        )}
        <Button size="sm" variant="secondary" icon={Users} aria-label={`Someone is in ${a.name}`} onClick={() => actions.someoneThere(a.id)}>
          Someone is there
        </Button>
      </div>
      {asking && (
        <Modal title={`${a.name}: did you look yourself?`} onClose={() => setAsking(false)} size="sm" role="alertdialog">
          <p className="text-sm text-ink-2">Only say yes if you are there now and looked at all of it{a.kind === "bathroom" ? ", every stall included" : ", corners and doorways included"}. Your name is saved with it, and other staff will rely on it.</p>
          <p className="mt-2 text-sm text-ink-2">It counts for 10 minutes, or until something is noticed there. It doesn&apos;t mean the place is safe.</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              icon={UserCheck}
              onClick={() => {
                actions.checkArea(a.id);
                setAsking(false);
              }}
            >
              Yes, I looked. Nobody is there.
            </Button>
          </div>
        </Modal>
      )}
    </li>
  );
}
