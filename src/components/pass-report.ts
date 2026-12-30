"use client";

import { useEffect, useState } from "react";
import type { PassReport } from "@/server/reports";
import { api } from "@/state/demo";

/** A real school's own numbers for the last `days` school days. 0 = don't ask (demo schools). */
export function usePassReport(days: number): { report?: PassReport; error?: string } {
  const [got, setGot] = useState<{ days: number; report?: PassReport; error?: string } | null>(null);
  useEffect(() => {
    if (!days) return;
    let live = true;
    api<PassReport>(`/api/reports?days=${days}`)
      .then((r) => live && setGot(r.ok ? { days, report: r.data } : { days, error: r.data.error ?? "Please try again in a moment." }))
      .catch(() => live && setGot({ days, error: "Couldn't reach the HallTempo server." }));
    return () => {
      live = false;
    };
  }, [days]);
  return got?.days === days ? got : {};
}
