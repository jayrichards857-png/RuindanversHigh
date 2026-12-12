"use client";

import { Bell, BellOff, CheckCheck, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatRelative } from "@/lib/format";
import { NOTIF_CATEGORY_LABEL, ROLE_CATEGORIES, buildNotifications, type NotifCategory, type Notification } from "@/lib/notifications";
import type { View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { useInspector } from "./inspector";
import { cx } from "./ui";

export function useNotifications() {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  // Recompute every 5 seconds of school time; cheap enough and keeps the list stable.
  const bucket = Math.floor(now / 5000);
  const list = useMemo(
    () => buildNotifications(state, state.role, bucket * 5000, facilities),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.passes, state.alerts, state.audit, state.announcements, state.settings, state.role, bucket, facilities],
  );
  const read = new Set(state.notifRead[state.role]);
  const unread = list.filter((n) => !read.has(n.id));
  return { list, read, unread };
}

const SEV_ICON = { critical: CircleAlert, warning: TriangleAlert, info: Info, success: CircleCheck };
const SEV_COLOR = { critical: "text-crit-ink bg-crit-bg", warning: "text-warn-ink bg-warn-bg", info: "text-brand-700 bg-brand-50", success: "text-good-ink bg-good-bg" };

export function NotificationBell({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { state, actions } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const { list, read, unread } = useNotifications();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread" | NotifCategory>("all");
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => panelRef.current && !panelRef.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cats = ROLE_CATEGORIES[state.role].filter((c) => list.some((n) => n.category === c));
  const shown = list.filter((n) => (filter === "all" ? true : filter === "unread" ? !read.has(n.id) : n.category === filter));
  const critical = unread.some((n) => n.severity === "critical");

  const openItem = (n: Notification) => {
    actions.markRead([n.id]);
    setOpen(false);
    if (n.view) onNavigate(n.view);
    if (n.passId && state.role !== "student") inspector.open({ kind: "pass", id: n.passId });
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Notifications, ${unread.length} unread`}
        className="relative grid size-10 place-items-center rounded-lg text-ink-2 hover:bg-canvas hover:text-ink"
      >
        <Bell className="size-5" aria-hidden />
        {unread.length > 0 && (
          <span className={cx("tabular absolute right-1 top-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-bold leading-[18px] text-white", critical ? "bg-crit" : "bg-brand-600")}>
            {unread.length > 99 ? "99+" : unread.length}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="fixed inset-x-2 top-16 z-40 animate-fade-in rounded-2xl border border-line bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[400px]">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <div className="font-display text-[15px] font-semibold text-ink">Notifications</div>
              <div className="text-xs text-ink-3">{unread.length ? `${unread.length} unread` : "You're all caught up"}</div>
            </div>
            <button
              type="button"
              disabled={!unread.length}
              onClick={() => actions.markRead(unread.map((n) => n.id))}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-40"
            >
              <CheckCheck className="size-4" aria-hidden /> Mark all read
            </button>
          </div>
          <div className="scroll-thin flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2" role="radiogroup" aria-label="Filter notifications">
            {(["all", "unread", ...cats] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={filter === c}
                onClick={() => setFilter(c)}
                className={cx(
                  "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold",
                  filter === c ? "border-navy-800 bg-navy-800 text-white" : "border-line bg-white text-ink-2 hover:border-line-strong",
                )}
              >
                {c === "all" ? "All" : c === "unread" ? `Unread (${unread.length})` : NOTIF_CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          <ul className="scroll-thin max-h-[min(60vh,460px)] overflow-y-auto p-2">
            {shown.length === 0 && (
              <li className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-ink-3">
                <BellOff className="size-5" aria-hidden /> Nothing here.
              </li>
            )}
            {shown.map((n) => {
              const Icon = SEV_ICON[n.severity];
              const isRead = read.has(n.id);
              return (
                <li key={n.id} className="group relative">
                  <button type="button" onClick={() => openItem(n)} className={cx("flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left hover:bg-canvas", !isRead && "bg-brand-50/40")}>
                    <span className={cx("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", SEV_COLOR[n.severity])}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1 pr-5">
                      <span className={cx("block text-[13px] leading-snug text-ink", !isRead && "font-semibold")}>{n.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-xs text-ink-2">{n.detail}</span>
                      <span className="mt-1 block text-[11px] text-ink-3">
                        {NOTIF_CATEGORY_LABEL[n.category]} · {formatRelative(n.at, now)}
                      </span>
                    </span>
                  </button>
                  {!isRead && (
                    <button
                      type="button"
                      onClick={() => actions.markRead([n.id])}
                      className="absolute right-2 top-3 size-2.5 rounded-full bg-brand-600 ring-4 ring-white hover:bg-brand-700"
                      aria-label={`Mark “${n.title}” as read`}
                      title="Mark as read"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
