"use client";

import { Megaphone, SendHorizontal } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { initials } from "@/lib/chat-sim";
import { PERSONA } from "@/lib/school";
import { formatClock } from "@/lib/format";
import { buildNotifications } from "@/lib/notifications";
import { cx } from "@/components/ui";
import { chatIdentity, useDemo, useNow, useSession } from "@/state/demo";

type Item =
  | { kind: "message"; id: string; at: number; author: string; authorRole: string; text: string }
  | { kind: "announcement"; id: string; at: number; author: string; title: string; text: string; severity: "info" | "warning" | "critical" };

const TINTS = ["bg-brand-50 text-brand-700", "bg-[#fde7ef] text-[#a12457]", "bg-[#e3f5ec] text-[#0b6b47]", "bg-[#fff0e2] text-[#a4400d]", "bg-[#efe8fd] text-[#5b2bb3]"];
const tintFor = (name: string) => TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

/** Shared school-wide staff chat. In demo schools simulated people post too. */
export function ChatView() {
  const session = useSession();
  const { state, actions } = useDemo();
  const now = useNow();
  const me = chatIdentity(state);
  const [draft, setDraft] = useState("");
  const [asAnnouncement, setAsAnnouncement] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Where "New" starts: whatever was unread when the chat was opened.
  const [readMark] = useState(() => (me ? state.chatReadAt[me.key] : 0));

  const items = useMemo<Item[]>(() => {
    // Messages are always in the past; no clock filter, so a sent message shows instantly.
    const msgs: Item[] = state.chat.map((m) => ({ kind: "message", ...m }));
    const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
    const anns: Item[] = state.announcements
      .filter((a) => a.audience !== "students" && !a.withdrawnAt && a.createdAt >= dayStart && a.createdAt <= now)
      .map((a) => ({ kind: "announcement", id: a.id, at: a.createdAt, author: a.createdBy.replace(PERSONA.admin.name, PERSONA.admin.short), title: a.title, text: a.body, severity: a.severity }));
    return [...msgs, ...anns].sort((a, b) => a.at - b.at);
  }, [state.chat, state.announcements, now]);

  const lastId = items[items.length - 1]?.id;
  const { readChat, markRead } = actions;
  const chatNotifIds = useMemo(
    () => buildNotifications(state, state.role, now).filter((n) => n.category === "chat").map((n) => n.id),
    // only recompute when new messages arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lastId, state.role],
  );

  // Opening the chat marks it read, and keeps it read while open.
  useEffect(() => {
    readChat();
    if (chatNotifIds.length) markRead(chatNotifIds);
  }, [lastId, readChat, markRead, chatNotifIds]);

  // Follow new messages when the reader is already at the bottom.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  if (!me) return null;

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    if (asAnnouncement && state.role === "admin") {
      const firstLine = text.split("\n")[0];
      actions.publishAnnouncement({
        title: firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine,
        body: text.includes("\n") ? text.slice(firstLine.length).trim() : "",
        audience: "staff",
        severity: "info",
        expiresAt: now + 2 * 60 * 60_000,
      });
      setAsAnnouncement(false);
    } else actions.sendChat(text);
    setDraft("");
    stick.current = true;
  };

  const firstUnread = items.findIndex((i) => i.at > readMark && !(i.kind === "message" && i.author === me.name));

  return (
    <div className="mx-auto flex h-[calc(100dvh-13rem)] min-h-[420px] max-w-3xl flex-col md:h-[calc(100dvh-11rem)]">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Teacher Chat</h1>
          <p className="text-sm text-ink-3">All teachers and administrators at {state.settings.general.schoolName}. Students can&apos;t see this.</p>
        </div>
        {session.demo && <span className="rounded-full bg-canvas px-2.5 py-1 text-xs font-medium text-ink-3">Demo conversation · simulated staff</span>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-white">
        <div
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="scroll-thin min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-4 sm:px-5"
          role="log"
          aria-label="Teacher Chat messages"
          aria-live="polite"
        >
          {items.map((item, i) => {
            const prev = items[i - 1];
            const grouped = item.kind === "message" && prev?.kind === "message" && prev.author === item.author && item.at - prev.at < 5 * 60_000 && i !== firstUnread;
            return (
              <Fragment key={item.id}>
                {i === firstUnread && (
                  <div className="flex items-center gap-3 py-2" aria-label="New messages">
                    <span className="h-px flex-1 bg-brand-200" />
                    <span className="text-xs font-semibold text-brand-600">New</span>
                    <span className="h-px flex-1 bg-brand-200" />
                  </div>
                )}
                {item.kind === "announcement" ? (
                  <div className={cx("my-3 rounded-xl border px-4 py-3", item.severity === "critical" ? "border-crit/40 bg-crit-bg/50" : item.severity === "warning" ? "border-warn/50 bg-warn-bg/50" : "border-brand-200 bg-brand-50/70")}>
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-700">
                      <Megaphone className="size-3.5" aria-hidden /> Announcement
                      <span className="font-normal normal-case tracking-normal text-ink-3">
                        {item.author} · {formatClock(item.at)}
                      </span>
                    </div>
                    <p className="mt-1 font-semibold text-ink">{item.title}</p>
                    {item.text && <p className="mt-0.5 text-sm text-ink-2">{item.text}</p>}
                  </div>
                ) : (
                  <div className={cx("flex gap-3", grouped ? "pt-0" : "pt-3")}>
                    {grouped ? (
                      <span className="w-9 shrink-0" aria-hidden />
                    ) : (
                      <span className={cx("grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold", tintFor(item.author))} aria-hidden>
                        {initials(item.author)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      {!grouped && (
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-semibold text-ink">{item.author === me.name ? `${item.author} (you)` : item.author}</span>
                          <span className="text-xs text-ink-3">{item.authorRole}</span>
                          <time className="text-xs text-ink-3">{formatClock(item.at)}</time>
                        </div>
                      )}
                      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{item.text}</p>
                    </div>
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>

        <form
          className="border-t border-line p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <div className="flex items-end gap-2">
            <label className="sr-only" htmlFor="chat-input">
              Message all staff
            </label>
            <textarea
              id="chat-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 500))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={1}
              placeholder={asAnnouncement ? "Write an announcement for all staff" : "Message all staff"}
              className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-line-strong bg-white px-3.5 py-2.5 text-base text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label={asAnnouncement ? "Post announcement" : "Send message"}
              className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-white transition-colors hover:bg-brand-700 disabled:bg-line-strong"
            >
              {asAnnouncement ? <Megaphone className="size-5" aria-hidden /> : <SendHorizontal className="size-5" aria-hidden />}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
            <span>Enter to send · Shift+Enter for a new line</span>
            {state.role === "admin" && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-ink-2">
                <input type="checkbox" checked={asAnnouncement} onChange={(e) => setAsAnnouncement(e.target.checked)} className="size-4 accent-[var(--color-brand-600)]" />
                Post as staff announcement
              </label>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

/** Unread Teacher Chat messages for the current staff role. */
export function useChatUnread() {
  const { state } = useDemo();
  const now = useNow();
  const me = chatIdentity(state);
  if (!me) return 0;
  const since = state.chatReadAt[me.key];
  return state.chat.filter((m) => m.at > since && m.at <= now && m.author !== me.name).length;
}
