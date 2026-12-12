"use client";

import {
  ChartColumn,
  Check,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  Menu,
  Presentation,
  RotateCcw,
  ScanEye,
  Settings as SettingsIcon,
  ShieldCheck,
  TicketPlus,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { currentPassFor, isOverdue, isUnverified } from "@/lib/passes";
import { blockAt, periodFor } from "@/lib/schedule";
import { PERSONA, SCHOOL, getStudent, getTeacher } from "@/lib/school";
import { formatClock, formatShortDay } from "@/lib/format";
import type { Role, View } from "@/lib/types";
import { useDemo, useFacilities, useNow } from "@/state/demo";
import { ROLE_VIEWS } from "@/state/router";
import { Avatar, Button, cx } from "./ui";

export const VIEW_META: Record<View, { label: string; icon: LucideIcon }> = {
  dashboard: { label: "Dashboard", icon: LayoutDashboard },
  "request-pass": { label: "Request a Pass", icon: TicketPlus },
  "active-passes": { label: "Active Passes", icon: ClipboardList },
  "bathroom-intelligence": { label: "Bathroom Intelligence", icon: ScanEye },
  analytics: { label: "Analytics", icon: ChartColumn },
  preferences: { label: "Settings", icon: SettingsIcon },
};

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

function personaFor(role: Role) {
  if (role === "student") {
    const s = getStudent(PERSONA.studentId);
    return { first: s.firstName, last: s.lastName, name: `${s.firstName} ${s.lastName}`, detail: `Grade ${s.grade} · Student` };
  }
  if (role === "teacher") {
    const t = getTeacher(PERSONA.teacherId);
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
    const attention = mine.filter((p) => isOverdue(p, now, state.settings) || isUnverified(p)).length;
    return pending + attention ? { "active-passes": { text: String(pending + attention), tone: attention ? "crit" : "warn" } } : {};
  }
  if (role === "admin") {
    const alerts = Object.values(facilities).filter((f) => f.level !== "normal").length;
    const overdue = state.passes.filter((p) => isOverdue(p, now, state.settings)).length;
    return {
      ...(alerts ? { "bathroom-intelligence": { text: String(alerts), tone: "crit" as const } } : {}),
      ...(overdue ? { "active-passes": { text: String(overdue), tone: "warn" as const } } : {}),
    };
  }
  const cur = currentPassFor(state, PERSONA.studentId);
  if (cur) return { dashboard: { text: cur.status === "pending" ? "Pending" : "Active", tone: cur.status === "pending" ? "warn" : "brand" } };
  return {};
}

function Sidebar({ role, view, onNavigate, onClose, mobile }: { role: Role; view: View; onNavigate: (v: View) => void; onClose?: () => void; mobile?: boolean }) {
  const persona = personaFor(role);
  const badges = useNavBadges(role);
  return (
    <nav
      aria-label="Main navigation"
      className={cx(
        "flex h-full flex-col bg-navy-900 text-navy-200",
        mobile ? "w-72" : "w-[76px] lg:w-64",
      )}
    >
      <div className={cx("flex items-center gap-3 px-4 pt-5 pb-6", !mobile && "justify-center lg:justify-start")}>
        <BrandMark className="size-9 shrink-0" />
        <div className={cx("min-w-0", !mobile && "hidden lg:block")}>
          <div className="font-display text-lg font-bold leading-none tracking-tight text-white">PassSmart</div>
          <div className="mt-1 text-[11px] leading-tight text-navy-300">Intelligent School Movement Management</div>
        </div>
        {mobile && (
          <button type="button" onClick={onClose} className="ml-auto grid size-9 place-items-center rounded-lg text-navy-200 hover:bg-navy-800" aria-label="Close menu">
            <X className="size-5" />
          </button>
        )}
      </div>

      <div className={cx("mx-3 mb-4 rounded-xl bg-navy-800/70 p-3", !mobile && "hidden lg:block")}>
        <div className="flex items-center gap-3">
          <Avatar first={persona.first} last={persona.last} size="md" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">{persona.name}</div>
            <div className="truncate text-xs text-navy-300">{persona.detail}</div>
          </div>
        </div>
      </div>

      <ul className="flex flex-1 flex-col gap-1 px-3">
        {ROLE_VIEWS[role].map((v) => {
          const meta = VIEW_META[v];
          const active = v === view;
          const badge = badges[v];
          return (
            <li key={v}>
              <button
                type="button"
                onClick={() => {
                  onNavigate(v);
                  onClose?.();
                }}
                title={meta.label}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "group relative flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
                  !mobile && "justify-center lg:justify-start",
                  active ? "bg-white/10 text-white" : "text-navy-200 hover:bg-white/5 hover:text-white",
                )}
              >
                {active && <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-brand-500" aria-hidden />}
                <meta.icon className="size-[18px] shrink-0" aria-hidden />
                <span className={cx("truncate", !mobile && "hidden lg:inline")}>{meta.label}</span>
                {badge && (
                  <span
                    className={cx(
                      "ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                      badge.tone === "crit" && "bg-crit text-white",
                      badge.tone === "warn" && "bg-warn text-navy-950",
                      badge.tone === "brand" && "bg-brand-500 text-white",
                      !mobile && "absolute right-1.5 top-1.5 lg:static",
                    )}
                  >
                    {badge.text}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className={cx("m-3 rounded-xl border border-white/10 p-3 text-[11px] leading-relaxed text-navy-300", !mobile && "hidden lg:block")}>
        <span className="font-semibold text-navy-200">Demo environment.</span> {SCHOOL.name} and every person, pass and
        sensor reading here are fictional and simulated in your browser.
      </div>
    </nav>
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
            onClick={() => onChange(r)}
            className={cx(
              "inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors sm:px-3 sm:text-[13px]",
              active ? "bg-navy-800 text-white shadow-sm" : "text-ink-2 hover:bg-white hover:text-ink",
            )}
          >
            <m.icon className={cx("size-4", !active && "max-[399px]:hidden")} aria-hidden />
            <span className="hidden sm:inline">{m.label}</span>
            <span className="sm:hidden">{m.short}</span>
          </button>
        );
      })}
    </div>
  );
}

function SchoolClock() {
  const now = useNow();
  const block = blockAt(now);
  const left = Math.max(0, Math.ceil((block.end * 60_000 - (now - new Date(now).setHours(0, 0, 0, 0))) / 60_000));
  return (
    <div className="hidden min-w-0 flex-1 items-center gap-3 md:flex">
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold text-ink">{SCHOOL.name}</div>
        <div className="tabular truncate text-xs text-ink-3">
          {formatShortDay(now)} · {formatClock(now)} · {block.label}
          {(block.kind === "class" || block.kind === "lunch" || block.kind === "passing") && ` · ${left} min left`}
        </div>
      </div>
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
        <span className="hidden xl:inline">Demo guide</span>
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
              Passes, activity and settings return to their starting state and the school clock goes back to 10:02 AM.
              Your current role is kept.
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
  const { actions } = useDemo();
  const [menuOpen, setMenuOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const switchRole = (r: Role, target?: View) => {
    actions.setRole(r);
    const next = target ?? (ROLE_VIEWS[r].includes(view) ? view : "dashboard");
    onNavigate(next);
  };

  return (
    <div className="flex min-h-screen">
      <div className="hidden shrink-0 bg-navy-900 md:block">
        <div className="sticky top-0 h-screen">
          <Sidebar role={role} view={view} onNavigate={onNavigate} />
        </div>
      </div>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-navy-950/50" onClick={() => setMenuOpen(false)} aria-hidden />
          <div className="relative h-full w-72 animate-fade-in shadow-2xl">
            <Sidebar role={role} view={view} onNavigate={onNavigate} onClose={() => setMenuOpen(false)} mobile />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-white/90 backdrop-blur">
          <div className="flex h-16 items-center gap-2 px-3 sm:gap-3 sm:px-6">
            <button
              type="button"
              className="grid size-10 place-items-center rounded-lg text-ink-2 hover:bg-canvas md:hidden"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="size-5" />
            </button>
            <div className="hidden items-center gap-2 sm:flex md:hidden">
              <BrandMark className="size-8" />
              <span className="font-display font-bold text-ink">PassSmart</span>
            </div>
            <SchoolClock />
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <span className="hidden text-xs font-medium text-ink-3 xl:inline">Viewing as</span>
              <RoleSwitcher role={role} onChange={(r) => switchRole(r)} />
              <div className="hidden sm:block">
                <DemoGuide onGo={(r, v) => switchRole(r, v)} />
              </div>
              <Button variant="ghost" icon={RotateCcw} onClick={() => setResetOpen(true)} title="Reset demo data" aria-label="Reset demo data">
                <span className="hidden 2xl:inline">Reset demo</span>
              </Button>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>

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
