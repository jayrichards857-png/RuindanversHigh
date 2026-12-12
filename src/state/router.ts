"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { Role, View } from "@/lib/types";

/**
 * Section routing lives in the URL hash (#dashboard, #active-passes, …) so the
 * prototype works as one static page anywhere, and back/forward still work.
 */
export const VIEWS: View[] = [
  "dashboard",
  "request-pass",
  "active-passes",
  "bathroom-intelligence",
  "analytics",
  "preferences",
];

export const ROLE_VIEWS: Record<Role, View[]> = {
  student: ["dashboard", "request-pass", "active-passes", "preferences"],
  teacher: ["dashboard", "active-passes", "preferences"],
  admin: ["dashboard", "active-passes", "bathroom-intelligence", "analytics", "preferences"],
};

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

function readHash(): string {
  return window.location.hash.replace(/^#/, "");
}

export function useView(role: Role): [View, (v: View) => void] {
  const raw = useSyncExternalStore(subscribe, readHash, () => "");
  const allowed = ROLE_VIEWS[role];
  const view = (VIEWS as string[]).includes(raw) && allowed.includes(raw as View) ? (raw as View) : "dashboard";
  const navigate = useCallback((v: View) => {
    if (readHash() !== v) window.location.hash = v;
    window.scrollTo({ top: 0 });
  }, []);
  return [view, navigate];
}

export function navigateTo(v: View) {
  if (readHash() !== v) window.location.hash = v;
  window.scrollTo({ top: 0 });
}
