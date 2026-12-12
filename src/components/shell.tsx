"use client";

import {
  BellRing,
  BookOpenCheck,
  Building2,
  ChartColumn,
  Check,
  ChevronDown,
  ClipboardList,
  FileClock,
  GraduationCap,
  History,
  Home,
  LayoutGrid,
  ListChecks,
  Megaphone,
  Presentation,
  RotateCcw,
  ScanEye,
  Scale,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  TicketPlus,
  TriangleAlert,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { currentPassFor } from "@/lib/passes";
import { operationalStatus } from "@/lib/policy";
import { activeSchedule, blockAt, nextBlock, periodFor } from "@/lib/schedule";
import { PERSONA, SCHOOL, getStudent, getTeacher } from "@/lib/school";
import { formatClock } from "@/lib/format";
import type { Role, View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { ROLE_VIEWS } from "@/state/router";
import { NotificationBell } from "./notifications";
import { SearchPalette } from "./search";
import { Avatar, Button, cx } from "./ui";

export const VIEW_META: Record<View, { label: string; icon: LucideIcon }> = {
  dashboard: { label: "Home", icon: Home },
  "request-pass": { label: "Request a Pass", icon: TicketPlus },
  "pass-history": { label: "Pass History", icon: History },
  guidelines: { label: "Guidelines", icon: BookOpenCheck },
  "active-passes": { label: "Active Passes", icon: ClipboardList },
  attention: { label: "Attention Queue", icon: BellRing },
  "my-class": { label: "My Class", icon: Users },
  alerts: { label: "Alerts", icon: TriangleAlert },
  announcements: { label: "Announcements", icon: Megaphone },
  building: { label: "Building", icon: Building2 },
  "bathroom-intelligence": { label: "Bathroom Intelligence", icon: ScanEye },
  facilities: { label: "Facility Intelligence", icon: Warehouse },
  analytics: { label: "Analytics", icon: ChartColumn },
  policies: { label: "Policies", icon: Scale },
  "audit-log": { label: "Audit Log", icon: FileClock },
  preferences: { label: "Settings", icon: SettingsIcon },
};

export const VIEW_LABELS = Object.fromEntries(Object.entries(VIEW_META).map(([k, v]) => [k, v.label])) as Record<View, string>;

export const ROLE_META: Record<Role, { label: string; short: string; icon: LucideIcon }> = {
  student: { label: "Student", short: "Student", icon: GraduationCap },
  teacher: { label: "Teacher", short: "Teacher", icon: Presentation },
  admin: { label: "Administrator", short: "Admin", icon: ShieldCheck },
};

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" className={className} aria-hidden>
      <rect width="36" height="36" rx="10" fill="#1f63e0" />
      <path d="M11 27V16.5a7 7 0 0 1 14 0V27" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M7 27h22" stroke="#9fc0ff" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="18" cy="17" r="2.9" fill="#fff" />
      <path d="M18 20v4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

function personaFor(role: Role, substitute?: string) {
  if (role === "student") {
    const s = getStudent(PERSONA.studentId);
    return { first: s.firstName, last: s.lastName, name: `${s.firstName} ${s.lastName}`, detail: `Grade ${s.grade} · Student` };
  }
  if (role === "teacher") {
    const t = getTeacher(PERSONA.teacherId);
    if (substitute) {
      const [first, last] = substitute.replace(/^(Ms|Mr|Mrs|Dr)\.\s*/, "").split(" ");
      return { first, last: last ?? first, name: substitute, detail: `Substitute · ${t.room}` };
    }
    const [first, last] = t.name.split(" ");
    return { first, last, name: `Mr. ${t.name}`, detail: `${t.subject} · ${t.room}` };
  }
  return { first: "Elena", last: "Marsh", name: PERSONA.admin.name, detail: PERSONA.admin.title };
}

function useNavBadges(role: Role): Partial<Record<View, { text: string; tone: "warn" | "crit" | "brand" }>> {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  if (role === "teacher") {
    const mine = state.passes.filter((p) => p.teacherId === PERSONA.teacherId);
    const pending = mine.filter((p) => p.status === "pending").length;
    const ops = mine.map((p) => operationalStatus(p, now, state.settings)).filter((s) => s && s !== "active" && s !== "on-hold");
    const serious = ops.some((s) => s === "overdue" || s === "unresolved");
    return {
      ...(pending ? { dashboard: { text: String(pending), tone: "warn" as const } } : {}),
      ...(ops.length ? { attention: { text: String(ops.length), tone: serious ? ("crit" as const) : ("warn" as const) } } : {}),
    };
  }
  if (role === "admin") {
    const open = state.alerts.filter((a) => a.status === "open" && (a.scope === "admin" || a.type === "pass-unresolved"));
    const facility = Object.values(facilities).filter((f) => f.level !== "normal" || f.confidence.level === "low" || f.confidence.level === "insufficient").length;
    const overdue = state.passes.filter((p) => {
      const s = operationalStatus(p, now, state.settings);
      return s === "overdue" || s === "unresolved";
    }).length;
    return {
      ...(open.length ? { alerts: { text: String(open.length), tone: open.some((a) => a.severity === "critical") ? ("crit" as const) : ("warn" as const) } } : {}),
      ...(facility ? { "bathroom-intelligence": { text: String(facility), tone: "warn" as const } } : {}),
      ...(overdue ? { "active-passes": { text: String(overdue), tone: "warn" as const } } : {}),
    };
  }
  const cur = currentPassFor(state, PERSONA.studentId);
  if (cur) return { dashboard: { text: cur.status === "pending" ? "Pending" : "Active", tone: cur.status === "pending" ? "warn" : "brand" } };
  return {};
}

/** Main tabs per role (icon above label); everything else lives under More. */
const PRIMARY: Record<Role, View[]> = {
  student: ["dashboard", "request-pass", "pass-history", "guidelines"],
  teacher: ["dashboard", "active-passes", "attention", "my-class"],
  admin: ["dashboard", "active-passes", "alerts", "bathroom-intelligence"],
};

const TAB_LABEL: Partial<Record<View, string>> = {
  dashboard: "Home",
  "request-pass": "Request",
  "pass-history": "History",
  guidelines: "Rules",
  "active-passes": "Passes",
  attention: "Check-ins",
  "bathroom-intelligence": "Bathrooms",
};
const tabLabel = (v: View) => TAB_LABEL[v] ?? VIEW_META[v].label;

function NavBadge({ badge, className }: { badge?: { text: string; tone: "warn" | "crit" | "brand" }; className?: string }) {
  if (!badge) return null;
  return (
    <span
      className={cx(
        "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
        badge.tone === "crit" && "bg-crit text-white",
        badge.tone === "warn" && "bg-warn text-navy-950",
        badge.tone === "brand" && "bg-brand-600 text-white",
        className,
      )}
    >
      {badge.text}
    </span>
  );
}

function TabButton({ v, active, badge, onClick, compact }: { v: View; active: boolean; badge?: { text: string; tone: "warn" | "crit" | "brand" }; onClick: () => void; compact?: boolean }) {
  const meta = VIEW_META[v];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative flex min-w-0 flex-col items-center justify-center gap-0.5 font-semibold transition-colors",
        compact ? "h-14 flex-1 px-1 text-[11px]" : "h-16 min-w-[72px] px-2.5 text-[13px]",
        active ? "text-brand-600" : "text-ink-3 hover:text-ink",
      )}
    >
      <meta.icon className={compact ? "size-5" : "size-[22px]"} aria-hidden />
      <span className="max-w-full truncate">{tabLabel(v)}</span>
      {active && <span className={cx("absolute rounded-full bg-brand-600", compact ? "inset-x-4 top-0 h-[3px]" : "inset-x-3 bottom-0 h-[3px]")} aria-hidden />}
      <NavBadge badge={badge} className={cx("absolute", compact ? "right-[calc(50%-22px)] top-1.5" : "right-2 top-2")} />
    </button>
  );
}

function MoreMenu({
  role,
  view,
  onNavigate,
  onGuideGo,
  onReset,
  compact,
}: {
  role: Role;
  view: View;
  onNavigate: (v: View) => void;
  onGuideGo: (role: Role, view: View) => void;
  onReset: () => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const steps = useGuideSteps();
  const done = steps.filter((x) => x.done).length;
  const ref = useRef<HTMLDivElement>(null);
  const badges = useNavBadges(role);
  const now = useNow();
  const { state } = useDemo();
  const substitute = state.coverage.find((c) => c.teacherId === PERSONA.teacherId)?.substitute;
  const persona = personaFor(role, substitute);
  const more = ROLE_VIEWS[role].filter((v) => !PRIMARY[role].includes(v));
  const activeInMore = more.includes(view);
  const anyBadge = more.map((v) => badges[v]).find(Boolean);
  const block = blockAt(now);
  const next = nextBlock(now);
  const midnight = new Date(now).setHours(0, 0, 0, 0);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={cx("relative", compact && "flex flex-1")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cx(
          "relative flex min-w-0 flex-col items-center justify-center gap-0.5 font-semibold transition-colors",
          compact ? "h-14 flex-1 px-1 text-[11px]" : "h-16 min-w-[72px] px-2.5 text-[13px]",
          activeInMore || open ? "text-brand-600" : "text-ink-3 hover:text-ink",
        )}
      >
        <LayoutGrid className={compact ? "size-5" : "size-[22px]"} aria-hidden />
        <span>More</span>
        {activeInMore && <span className={cx("absolute rounded-full bg-brand-600", compact ? "inset-x-4 top-0 h-[3px]" : "inset-x-3 bottom-0 h-[3px]")} aria-hidden />}
        {anyBadge && <span className={cx("absolute size-2.5 rounded-full ring-2 ring-white", anyBadge.tone === "crit" ? "bg-crit" : "bg-warn", compact ? "right-[calc(50%-16px)] top-2" : "right-5 top-3")} aria-hidden />}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="More pages"
          className={cx(
            "z-50 animate-fade-in rounded-2xl border border-line bg-white p-2 shadow-xl",
            compact ? "fixed inset-x-3 bottom-[72px] max-h-[70vh] overflow-y-auto" : "absolute left-1/2 top-[60px] w-72 -translate-x-1/2",
          )}
        >
          <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1">
            <Avatar first={persona.first} last={persona.last} size="md" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-ink">{persona.name}</div>
              <div className="truncate text-xs text-ink-3">{persona.detail}</div>
            </div>
          </div>
          <div className="tabular border-b border-line px-2 py-2 text-xs text-ink-3">
            {formatClock(now)} · <span className="font-semibold text-ink-2">{block.label}</span>
            {next && ` · next ${next.label} at ${formatClock(midnight + next.start * 60_000)}`}
            <span className="block">{activeSchedule().name}</span>
          </div>
          <ul className="mt-1">
            {more.map((v) => {
              const meta = VIEW_META[v];
              return (
                <li key={v}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onNavigate(v);
                      setOpen(false);
                    }}
                    aria-current={v === view ? "page" : undefined}
                    className={cx("flex h-10 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-medium", v === view ? "bg-brand-50 text-brand-700" : "text-ink hover:bg-canvas")}
                  >
                    <meta.icon className="size-[18px] shrink-0 text-ink-3" aria-hidden />
                    <span className="flex-1 truncate">{meta.label}</span>
                    <NavBadge badge={badges[v]} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 border-t border-line pt-1">
            <button
              type="button"
              onClick={() => setGuideOpen((g) => !g)}
              aria-expanded={guideOpen}
              className="flex h-10 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-medium text-ink hover:bg-canvas"
            >
              <ListChecks className="size-[18px] shrink-0 text-ink-3" aria-hidden />
              <span className="flex-1">Demo guide</span>
              <span className="tabular rounded-full bg-brand-50 px-1.5 text-xs font-semibold text-brand-700">
                {done}/{steps.length}
              </span>
            </button>
            {guideOpen && (
              <ol className="mb-1 space-y-0.5 px-1">
                {steps.map((st, i) => (
                  <li key={st.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-[12px]">
                    <span className={cx("grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold", st.done ? "bg-good-ink text-white" : "bg-canvas text-ink-2 ring-1 ring-line")}>
                      {st.done ? <Check className="size-3" aria-label="Done" /> : i + 1}
                    </span>
                    <span className={cx("min-w-0 flex-1", st.done ? "text-ink-3 line-through" : "text-ink")}>{st.label}</span>
                    <button
                      type="button"
                      onClick={() => {
                        onGuideGo(st.role, st.view);
                        setOpen(false);
                      }}
                      className="shrink-0 rounded-md px-1.5 py-0.5 font-semibold text-brand-700 hover:bg-brand-50"
                    >
                      Go
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onReset();
              }}
              className="flex h-10 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-medium text-ink hover:bg-canvas"
            >
              <RotateCcw className="size-[18px] shrink-0 text-ink-3" aria-hidden />
              Reset demo data
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Compact role picker for narrow screens. */
function RoleMenu({ role, onChange }: { role: Role; onChange: (r: Role) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const M = ROLE_META[role];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Viewing as ${M.label}. Change role`}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-navy-800 px-3 text-[13px] font-semibold text-white"
      >
        <M.icon className="size-4" aria-hidden />
        {M.short}
        <ChevronDown className="size-3.5" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Demo role" className="absolute right-0 top-12 z-50 w-48 animate-fade-in rounded-2xl border border-line bg-white p-1.5 shadow-xl">
          {(Object.keys(ROLE_META) as Role[]).map((r) => {
            const m = ROLE_META[r];
            return (
              <button
                key={r}
                type="button"
                role="menuitemradio"
                aria-checked={r === role}
                onClick={() => {
                  setOpen(false);
                  onChange(r);
                }}
                className={cx("flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm font-medium", r === role ? "bg-brand-50 text-brand-700" : "text-ink hover:bg-canvas")}
              >
                <m.icon className="size-4" aria-hidden />
                {m.label}
                {r === role && <Check className="ml-auto size-4" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RoleSwitcher({ role, onChange }: { role: Role; onChange: (r: Role) => void }) {
  return (
    <div role="radiogroup" aria-label="Demo role" className="inline-flex rounded-xl border border-line bg-canvas p-1">
      {(Object.keys(ROLE_META) as Role[]).map((r) => {
        const m = ROLE_META[r];
        const active = r === role;
        return (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={m.label}
            onClick={() => onChange(r)}
            className={cx(
              "inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors sm:px-3 sm:text-[13px]",
              active ? "bg-navy-800 text-white shadow-sm" : "text-ink-2 hover:bg-white hover:text-ink",
            )}
          >
            <m.icon className={cx("size-4", !active && "max-[399px]:hidden")} aria-hidden />
            <span className="hidden 2xl:inline">{m.label}</span>
            <span className="2xl:hidden">{m.short}</span>
          </button>
        );
      })}
    </div>
  );
}

interface GuideStep {
  id: string;
  label: string;
  done: boolean;
  role: Role;
  view: View;
}

function useGuideSteps(): GuideStep[] {
  const { state } = useDemo();
  const mine = state.passes.filter((p) => p.studentId === PERSONA.studentId && p.requestedAt >= state.sessionStart);
  const bathroom = mine.filter((p) => p.destinationId.startsWith("bath"));
  const approvedByTeacher = mine.some((p) => p.decidedBy === "teacher" && p.startedAt);
  const v = (k: string) => state.visited.includes(k);
  return [
    { id: "request", label: "As the student, request a bathroom pass", done: bathroom.length > 0, role: "student", view: "request-pass" },
    { id: "approve", label: "Switch to teacher and approve the request", done: approvedByTeacher, role: "teacher", view: "dashboard" },
    { id: "see-pass", label: "Switch back to student and view the approved pass", done: v("student:pass-active"), role: "student", view: "dashboard" },
    { id: "admin", label: "As administrator, find the pass in the command center", done: v("admin:pass-active"), role: "admin", view: "dashboard" },
    { id: "camera", label: "Open Bathroom Intelligence (simulated camera analytics)", done: v("admin:bathroom-intelligence"), role: "admin", view: "bathroom-intelligence" },
    { id: "analytics", label: "Explore Analytics", done: v("admin:analytics"), role: "admin", view: "analytics" },
    { id: "policies", label: "Try the policy simulator", done: v("admin:policies"), role: "admin", view: "policies" },
    { id: "audit", label: "Review the audit log", done: v("admin:audit-log"), role: "admin", view: "audit-log" },
    { id: "return", label: "As the student, tap “I’m back” to end the pass", done: mine.some((p) => p.status === "returned"), role: "student", view: "dashboard" },
  ];
}

function DemoGuide({ onGo }: { onGo: (role: Role, view: View) => void }) {
  const [open, setOpen] = useState(false);
  const steps = useGuideSteps();
  const done = steps.filter((s) => s.done).length;
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={panelRef}>
      <Button variant="secondary" icon={ListChecks} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        <span className="hidden 2xl:inline">Demo guide</span>
        <span className="tabular rounded-full bg-brand-50 px-1.5 text-xs text-brand-700">
          {done}/{steps.length}
        </span>
      </Button>
      {open && (
        <div role="dialog" aria-label="Demo guide" className="absolute right-0 top-12 z-40 w-[min(92vw,380px)] animate-fade-in rounded-2xl border border-line bg-white p-4 shadow-xl">
          <div className="mb-1 font-display text-[15px] font-semibold text-ink">Try the full workflow</div>
          <p className="mb-3 text-[13px] text-ink-3">Steps check off automatically as you go. Each role sees the same live data.</p>
          <ol className="space-y-1.5">
            {steps.map((s, i) => (
              <li key={s.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-canvas">
                <span
                  className={cx(
                    "grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold",
                    s.done ? "bg-good-ink text-white" : "bg-canvas text-ink-2 ring-1 ring-line",
                  )}
                >
                  {s.done ? <Check className="size-3.5" aria-label="Done" /> : i + 1}
                </span>
                <span className={cx("min-w-0 flex-1 text-[13px]", s.done ? "text-ink-3 line-through decoration-ink-3/40" : "text-ink")}>{s.label}</span>
                <button
                  type="button"
                  onClick={() => {
                    onGo(s.role, s.view);
                    setOpen(false);
                  }}
                  className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                >
                  Go
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function ResetDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: () => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" onMouseDown={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reset-title"
        className="w-full max-w-md animate-fade-in rounded-2xl bg-white p-6 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <RotateCcw className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id="reset-title" className="font-display text-lg font-semibold text-ink">
              Reset demo data?
            </h2>
            <p className="mt-1 text-sm text-ink-2">
              Passes, alerts, announcements, policies, the audit log and settings return to their starting state, and the
              school clock goes back to 10:02 AM. Your current role is kept.
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Keep current data
          </Button>
          <Button ref={confirmRef} onClick={onConfirm} icon={RotateCcw}>
            Reset demo
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AppShell({
  role,
  view,
  onNavigate,
  children,
}: {
  role: Role;
  view: View;
  onNavigate: (v: View) => void;
  children: ReactNode;
}) {
  const { state, actions } = useDemo();
  const [resetOpen, setResetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const switchRole = (r: Role, target?: View) => {
    actions.setRole(r);
    const next = target ?? (ROLE_VIEWS[r].includes(view) ? view : "dashboard");
    onNavigate(next);
  };

  const badges = useNavBadges(role);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 px-3 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center gap-2.5">
            <BrandMark className="size-9 shrink-0" />
            <span className="hidden font-display text-lg font-bold tracking-tight text-navy-900 min-[420px]:inline">PassSmart</span>
          </div>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="ml-1 flex h-10 items-center gap-2 rounded-full bg-canvas px-3 text-sm text-ink-3 ring-1 ring-line transition-colors hover:text-ink lg:w-56 lg:px-4 xl:w-44 2xl:w-60"
            aria-label={role === "student" ? "Search (Ctrl+K)" : "Search students (Ctrl+K)"}
            title="Search (Ctrl+K)"
          >
            <Search className="size-[18px] shrink-0" aria-hidden />
            <span className="hidden flex-1 truncate text-left lg:inline">{role === "student" ? "Search" : "Search students"}</span>
          </button>
          <nav aria-label="Main navigation" className="order-last -mx-3 hidden w-full border-t border-line px-3 md:flex xl:order-none xl:mx-0 xl:w-auto xl:flex-1 xl:justify-center xl:border-0 xl:px-0">
            {PRIMARY[role].map((v) => (
              <TabButton key={v} v={v} active={v === view} badge={badges[v]} onClick={() => onNavigate(v)} />
            ))}
            <MoreMenu role={role} view={view} onNavigate={onNavigate} onGuideGo={(r, v) => switchRole(r, v)} onReset={() => setResetOpen(true)} />
          </nav>
          <div className="ml-auto flex h-16 shrink-0 items-center gap-1 sm:gap-2 xl:ml-0">
            <NotificationBell onNavigate={onNavigate} />
            <div className="hidden sm:block">
              <RoleSwitcher role={role} onChange={(r) => switchRole(r)} />
            </div>
            <div className="sm:hidden">
              <RoleMenu role={role} onChange={(r) => switchRole(r)} />
            </div>
            <div className="hidden 2xl:block">
              <DemoGuide onGo={(r, v) => switchRole(r, v)} />
            </div>
            <Button variant="ghost" icon={RotateCcw} onClick={() => setResetOpen(true)} title="Reset demo data" aria-label="Reset demo data" className="hidden 2xl:inline-flex" />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-24 pt-6 sm:px-6 md:pb-8 lg:px-8 lg:pt-8">{children}</main>
      <footer className="hidden border-t border-line bg-white px-6 py-3 text-center text-[11px] text-ink-3 md:block">
        Demo environment · {state.settings.general.schoolName} ({SCHOOL.code}) and every person, pass and sensor reading here are fictional and simulated in your browser.
      </footer>

      <nav aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {PRIMARY[role].map((v) => (
          <TabButton key={v} v={v} active={v === view} badge={badges[v]} onClick={() => onNavigate(v)} compact />
        ))}
        <MoreMenu role={role} view={view} onNavigate={onNavigate} onGuideGo={(r, v) => switchRole(r, v)} onReset={() => setResetOpen(true)} compact />
      </nav>

      {searchOpen && <SearchPalette role={role} onNavigate={onNavigate} viewLabels={VIEW_LABELS} onClose={closeSearch} />}

      <ResetDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={() => {
          setResetOpen(false);
          actions.reset();
        }}
      />
    </div>
  );
}

export function currentPeriodLabel(now: number) {
  return periodFor(now).label;
}
