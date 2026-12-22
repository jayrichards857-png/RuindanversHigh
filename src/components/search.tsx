"use client";

import { ArrowRight, Building2, DoorOpen, FileText, History, Search, User, Users } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatClock, formatShortDay, isSameDay } from "@/lib/format";
import { DESTINATIONS, KIND_LABEL, PERSONA, currentStudents, currentTeachers, findTeacher, floorShort, getDestination, getStudent, studentName } from "@/lib/school";
import type { Role, View } from "@/lib/types";
import { useCapabilities } from "@/state/capabilities";
import { useDemo, useNow } from "@/state/demo";
import { setPrefillDestination } from "@/state/prefill";
import { ROLE_VIEWS } from "@/state/router";
import { useInspector, type InspectTarget } from "./inspector";
import { cx } from "./ui";

interface Result {
  key: string;
  group: string;
  label: string;
  detail: string;
  icon: typeof Search;
  run: () => void;
}

const GROUP_ORDER = ["Pages", "Students", "Teachers", "Classrooms", "Destinations", "Passes", "History"];

function score(text: string, q: string) {
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 3;
  if (t.split(/[\s·,()-]+/).some((w) => w.startsWith(q))) return 2;
  return t.includes(q) ? 1 : 0;
}

/** Role-scoped global search: each role only finds records it may see. */
export function useSearchResults(query: string, role: Role, onNavigate: (v: View) => void, viewLabels: Record<View, string>, close: () => void): Result[] {
  const { state } = useDemo();
  const now = useNow();
  const caps = useCapabilities();
  const inspector = useInspector();
  const q = query.trim().toLowerCase();
  return useMemo(() => {
    if (!q) return [];
    const out: (Result & { s: number })[] = [];
    const inspect = (t: InspectTarget) => () => {
      close();
      inspector.open(t);
    };
    const add = (r: Result, text: string) => {
      const s = score(text, q);
      if (s) out.push({ ...r, s });
    };
    for (const v of ROLE_VIEWS[role]) {
      add({ key: `view:${v}`, group: "Pages", label: viewLabels[v], detail: "Go to page", icon: ArrowRight, run: () => (close(), onNavigate(v)) }, viewLabels[v]);
    }
    for (const d of DESTINATIONS) {
      const run =
        role === "student"
          ? () => {
              close();
              setPrefillDestination(d.id);
              onNavigate("request-pass");
            }
          : inspect({ kind: "destination", id: d.id });
      add({ key: `dest:${d.id}`, group: "Destinations", label: d.name, detail: `${KIND_LABEL[d.kind]} · ${d.location}`, icon: DoorOpen, run }, `${d.name} ${d.location} ${KIND_LABEL[d.kind]}`);
    }
    if (role === "student") {
      const mine = state.passes.filter((p) => p.studentId === PERSONA.studentId).sort((a, b) => b.requestedAt - a.requestedAt);
      for (const p of mine) {
        const d = getDestination(p.destinationId);
        add(
          {
            key: `pass:${p.id}`,
            group: "History",
            label: `${d.name} · ${p.reason}`,
            detail: `${isSameDay(p.requestedAt, now) ? "Today" : formatShortDay(p.requestedAt)} ${formatClock(p.requestedAt)} · ${p.status}`,
            icon: History,
            run: () => (close(), onNavigate("pass-history")),
          },
          `${d.name} ${p.reason} ${p.id} ${p.status}`,
        );
      }
      const t = findTeacher(getStudent(PERSONA.studentId).teacherId);
      if (t) add({ key: "my-teacher", group: "Teachers", label: t.displayName, detail: `${t.subject} · ${t.room}`, icon: User, run: () => (close(), onNavigate("dashboard")) }, `${t.name} ${t.displayName} ${t.room}`);
    } else {
      const students = currentStudents().filter((s) => role !== "teacher" || s.teacherId === PERSONA.teacherId);
      for (const s of students) {
        const t = findTeacher(s.teacherId);
        add({ key: `st:${s.id}`, group: "Students", label: `${s.firstName} ${s.lastName}`, detail: `Grade ${s.grade}${t ? ` · ${t.displayName}${t.room ? `, ${t.room}` : ""}` : ""}`, icon: User, run: inspect({ kind: "student", id: s.id }) }, `${s.firstName} ${s.lastName} ${s.id}`);
      }
      for (const t of currentTeachers()) {
        add({ key: `t:${t.id}`, group: "Teachers", label: t.displayName, detail: `${t.subject} · ${t.room}`, icon: Users, run: inspect({ kind: "teacher", id: t.id }) }, `${t.name} ${t.displayName} ${t.subject}`);
        add({ key: `room:${t.id}`, group: "Classrooms", label: t.room, detail: `${t.subject} · ${t.displayName} · ${floorShort(t.floor)}`, icon: Building2, run: inspect({ kind: "teacher", id: t.id }) }, `${t.room} room${t.room.replace(/\D/g, "")} floor ${t.floor}`);
      }
      const visible = state.passes
        .filter((p) => p.studentId && (role === "admin" || p.teacherId === PERSONA.teacherId))
        .filter((p) => caps.viewHistory || isSameDay(p.requestedAt, now))
        .sort((a, b) => b.requestedAt - a.requestedAt);
      for (const p of visible) {
        const d = getDestination(p.destinationId);
        const live = p.status === "active" || p.status === "pending";
        add(
          {
            key: `p:${p.id}`,
            group: live ? "Passes" : "History",
            label: `${studentName(p.studentId)} → ${d.name}`,
            detail: `${p.id} · ${isSameDay(p.requestedAt, now) ? "Today" : formatShortDay(p.requestedAt)} ${formatClock(p.requestedAt)} · ${p.status}`,
            icon: live ? DoorOpen : FileText,
            run: inspect({ kind: "pass", id: p.id }),
          },
          `${studentName(p.studentId)} ${d.name} ${p.id} ${p.reason} ${p.status}`,
        );
      }
    }
    out.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || b.s - a.s);
    const perGroup = new Map<string, number>();
    return out.filter((r) => {
      const n = perGroup.get(r.group) ?? 0;
      perGroup.set(r.group, n + 1);
      return n < (r.group === "History" ? 6 : 5);
    });
  }, [q, role, state.passes, now, caps.viewHistory, inspector, onNavigate, viewLabels, close]);
}

export function SearchPalette({ role, onNavigate, viewLabels, onClose }: { role: Role; onNavigate: (v: View) => void; viewLabels: Record<View, string>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useSearchResults(query, role, onNavigate, viewLabels, onClose);
  useEffect(() => inputRef.current?.focus(), []);
  const active = Math.min(cursor, Math.max(0, results.length - 1));
  const scope = role === "student" ? "destinations and your pass history" : role === "teacher" ? "your students, classrooms, destinations and class passes" : "students, teachers, classrooms, destinations, passes and history";

  return (
    <div className="fixed inset-0 z-[65] bg-navy-950/40 p-4 pt-[10vh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="mx-auto w-full max-w-xl animate-fade-in overflow-hidden rounded-2xl bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-5 shrink-0 text-ink-3" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(results.length - 1, c + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              }
              if (e.key === "Enter" && results[active]) results[active].run();
            }}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            placeholder="Search…"
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-ink-3 focus:outline-none"
          />
          <kbd className="hidden rounded border border-line px-1.5 text-[11px] text-ink-3 sm:block">Esc</kbd>
        </div>
        <div className="scroll-thin max-h-[60vh] overflow-y-auto p-2">
          {!query.trim() && <p className="px-3 py-6 text-center text-sm text-ink-3">Search {scope}.</p>}
          {query.trim() && !results.length && <p className="px-3 py-6 text-center text-sm text-ink-3">No matches for “{query}”.</p>}
          <ul id={listId} role="listbox" aria-label="Results">
            {results.map((r, i) => (
              <li key={r.key} role="presentation">
                {(i === 0 || results[i - 1].group !== r.group) && <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{r.group}</div>}
                <button
                  id={`${listId}-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setCursor(i)}
                  onClick={r.run}
                  className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", i === active ? "bg-brand-50" : "hover:bg-canvas")}
                >
                  <r.icon className="size-4 shrink-0 text-ink-3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{r.label}</span>
                    <span className="block truncate text-xs text-ink-3">{r.detail}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
