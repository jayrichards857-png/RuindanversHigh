"use client";

import { ArrowRight, Siren } from "lucide-react";
import { formatClock } from "@/lib/format";
import type { View } from "@/lib/types";
import { useDemo } from "@/state/demo";
import { cx } from "./ui";

/** On top of every screen of everyone at the school, for as long as it is on. */
export function SecureBanner({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  const { state } = useDemo();
  const s = state.secure;
  if (!s) return null;
  const student = state.role === "student";
  return (
    <div role="alert" className={cx("border-b text-sm", s.drill ? "border-warn bg-warn text-navy-950" : "border-crit bg-crit-ink text-white")}>
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 sm:px-6 lg:px-8">
        <Siren className="size-5 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          <strong>{s.drill ? "DRILL. Emergency Secure Mode is on" : "Emergency Secure Mode is on"}</strong> since {formatClock(s.since)}.{" "}
          {student
            ? "Do what your teacher tells you and follow your school's emergency plan. Routine passes are paused. In danger, call 911."
            : `Follow your school's emergency plan. New routine passes and automatic approval are paused.${s.by ? ` Started by ${s.by}.` : ""}`}
        </p>
        {!student && view !== "secure" && (
          <button type="button" onClick={() => onNavigate("secure")} className={cx("inline-flex h-9 items-center gap-1.5 rounded-lg px-3 font-semibold", s.drill ? "bg-navy-950 text-white" : "bg-white text-crit-ink")}>
            Areas and passes <ArrowRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
