"use client";

import {
  BellRing,
  BookOpenCheck,
  Building2,
  Cctv,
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
  MessagesSquare,
  Pause,
  Play,
  Presentation,
  RotateCcw,
  ScanEye,
  Scale,
  Search,
  Settings as SettingsIcon,
  SlidersHorizontal,
  FlaskConical,
  ShieldCheck,
  Siren,
  TicketPlus,
  TriangleAlert,
  Footprints,
  LogOut,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { currentPassFor } from "@/lib/passes";
import { operationalStatus } from "@/lib/policy";
import { activeSchedule, blockAt, nextBlock, periodFor } from "@/lib/schedule";
import { BATHROOM_IDS, PERSONA, getStudent, getTeacher } from "@/lib/school";
import { formatClock } from "@/lib/format";
import type { FacilityId, Role, View } from "@/lib/types";
import { useDemo, useFacilities, useNow, useSession } from "@/state/demo";
import { ROLE_VIEWS } from "@/state/router";
import { siteHref } from "@/site/links";
import { BrandMark } from "./brand";
import { NotificationBell } from "./notifications";
import { SearchPalette } from "./search";
import { SecureBanner } from "./secure-banner";
import { Avatar, Button, cx } from "./ui";
import { useChatUnread } from "@/views/chat";

export const VIEW_META: Record<View, { label: string; icon: LucideIcon }> = {
  dashboard: { label: "Home", icon: Home },
  "request-pass": { label: "Request a Pass", icon: TicketPlus },
  "pass-history": { label: "Pass History", icon: History },
  guidelines: { label: "Guidelines", icon: BookOpenCheck },
  "active-passes": { label: "Active Passes", icon: ClipboardList },
  attention: { label: "Check-ins", icon: BellRing },
  "my-class": { label: "My Class", icon: Users },
  alerts: { label: "Alerts", icon: TriangleAlert },
  announcements: { label: "Announcements", icon: Megaphone },
  building: { label: "Building settings", icon: Building2 },
  "bathroom-intelligence": { label: "Bathrooms", icon: ScanEye },
  hallways: { label: "Hallway Intelligence", icon: Footprints },
  cameras: { label: "Cameras and sensors", icon: Cctv },
  secure: { label: "Secure Mode", icon: Siren },
  people: { label: "People and devices", icon: UserCog },
  chat: { label: "Teacher Chat", icon: MessagesSquare },
  analytics: { label: "Reports", icon: ChartColumn },
  policies: { label: "Policies", icon: Scale },
  "audit-log": { label: "Change history", icon: FileClock },
  advanced: { label: "Advanced", icon: SlidersHorizontal },
  preferences: { label: "Settings", icon: SettingsIcon },
};

export const VIEW_LABELS = Object.fromEntries(Object.entries(VIEW_META).map(([k, v]) => [k, v.label])) as Record<View, string>;

export const ROLE_META: Record<Role, { label: string; short: string; icon: LucideIcon }> = {
  student: { label: "Student", short: "Student", icon: GraduationCap },
  teacher: { label: "Teacher", short: "Teacher", icon: Presentation },
  monitor: { label: "Hall monitor", short: "Monitor", icon: Footprints },
  admin: { label: "Administrator", short: "Admin", icon: ShieldCheck },
};

export { BrandMark };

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
    return { first, last, name: t.displayName, detail: `${t.subject} · ${t.room}` };
  }
  if (role === "monitor") {
    const name = PERSONA.monitor?.name ?? "Hall monitor";
    const words = name.replace(/^(Ms|Mr|Mrs|Mx|Dr)\.\s*/, "").split(" ");
    return { first: words[0], last: words[words.length - 1], name, detail: "Hall monitor" };
  }
  const parts = PERSONA.admin.name.replace(/^(Ms|Mr|Mrs|Dr)\.\s*/, "").split(" ");
  return { first: parts[0], last: parts[parts.length - 1], name: PERSONA.admin.name, detail: PERSONA.admin.title };
}

function useNavBadges(role: Role): Partial<Record<View, { text: string; tone: "warn" | "crit" | "brand" }>> {
  const { state } = useDemo();
  const now = useNow();
  const facilities = useFacilities();
  const chatUnread = useChatUnread();
  if (role === "teacher") {
    const mine = state.passes.filter((p) => p.teacherId === PERSONA.teacherId);
    const pending = mine.filter((p) => p.status === "pending").length;
    const ops = mine.map((p) => operationalStatus(p, now, state.settings)).filter((s) => s && s !== "active" && s !== "on-hold");
    const serious = ops.some((s) => s === "overdue" || s === "unresolved");
    return {
      ...(pending ? { dashboard: { text: String(pending), tone: "warn" as const } } : {}),
      ...(ops.length ? { attention: { text: String(ops.length), tone: serious ? ("crit" as const) : ("warn" as const) } } : {}),
      ...(chatUnread ? { chat: { text: String(chatUnread), tone: "brand" as const } } : {}),
    };
  }
  if (role === "admin") {
    const open = state.alerts.filter((a) => a.status === "open" && (a.scope === "admin" || a.type === "pass-unresolved"));
    const facility = Object.values(facilities).filter((f) => f.level !== "normal").length;
    const overdue = state.passes.filter((p) => {
      const s = operationalStatus(p, now, state.settings);
      return s === "overdue" || s === "unresolved";
    }).length;
    return {
      ...(open.length ? { alerts: { text: String(open.length), tone: open.some((a) => a.severity === "critical") ? ("crit" as const) : ("warn" as const) } } : {}),
      ...(facility ? { "bathroom-intelligence": { text: String(facility), tone: "warn" as const } } : {}),
      ...(overdue ? { "active-passes": { text: String(overdue), tone: "warn" as const } } : {}),
      ...(chatUnread ? { chat: { text: String(chatUnread), tone: "brand" as const } } : {}),
    };
  }
  if (role === "monitor") return {};
  const cur = currentPassFor(state, PERSONA.studentId);
  if (cur) return { dashboard: { text: cur.status === "pending" ? "Pending" : "Active", tone: cur.status === "pending" ? "warn" : "brand" } };
  return {};
}

/** Main tabs per role (icon above label); everything else lives under More. */
const PRIMARY: Record<Role, View[]> = {
  student: ["dashboard", "request-pass", "pass-history", "guidelines"],
  teacher: ["dashboard", "active-passes", "chat", "my-class"],
  monitor: ["dashboard", "secure", "preferences"],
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
  chat: "Chat",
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

function usePopover() {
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
  return { open, setOpen, ref };
}

/** Student and teacher pages that don't fit in the main tabs. */
function MoreMenu({ role, view, onNavigate, compact }: { role: Role; view: View; onNavigate: (v: View) => void; compact?: boolean }) {
  const { open, setOpen, ref } = usePopover();
  const badges = useNavBadges(role);
  const more = ROLE_VIEWS[role].filter((v) => !PRIMARY[role].includes(v));
  const activeInMore = more.includes(view);
  const anyBadge = more.map((v) => badges[v]).find(Boolean);
  if (!more.length) return null;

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
            compact ? "fixed inset-x-3 bottom-[72px] max-h-[70vh] overflow-y-auto" : "absolute left-1/2 top-[60px] w-64 -translate-x-1/2",
          )}
        >
          <ul>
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
                    className={cx("flex h-11 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-medium", v === view ? "bg-brand-50 text-brand-700" : "text-ink hover:bg-canvas")}
                  >
                    <meta.icon className="size-[18px] shrink-0 text-ink-3" aria-hidden />
                    <span className="flex-1 truncate">{meta.label}</span>
                    <NavBadge badge={badges[v]} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Demo tools for every role: who you are, the simulated clock, the guide, pause and reset. */
function DemoMenu({ role, onGuideGo, onReset }: { role: Role; onGuideGo: (role: Role, view: View) => void; onReset: () => void }) {
  const { open, setOpen, ref } = usePopover();
  const [guideOpen, setGuideOpen] = useState(false);
  const steps = useGuideSteps();
  const done = steps.filter((x) => x.done).length;
  const now = useNow();
  const { state, actions } = useDemo();
  const paused = state.settings.simulationPaused;
  const substitute = state.coverage.find((c) => c.teacherId === PERSONA.teacherId)?.substitute;
  const persona = personaFor(role, substitute);
  const block = blockAt(now);
  const next = nextBlock(now);
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
  const item = "flex h-11 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-medium text-ink hover:bg-canvas";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Demo menu: guide, clock, pause and reset"
        className={cx("relative inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-[13px] font-semibold ring-1 transition-colors", open ? "bg-brand-50 text-brand-700 ring-brand-200" : "bg-white text-ink-2 ring-line hover:text-ink")}
      >
        <FlaskConical className="size-[18px]" aria-hidden />
        <span className="hidden lg:inline xl:hidden 2xl:inline">Demo</span>
        {paused && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-warn ring-2 ring-white" aria-hidden />}
      </button>
      {open && (
        <div role="menu" aria-label="Demo menu" className="fixed inset-x-3 top-[68px] z-50 max-h-[80vh] animate-fade-in overflow-y-auto rounded-2xl border border-line bg-white p-2 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-80">
          <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1">
            <Avatar first={persona.first} last={persona.last} size="md" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-ink">{persona.name}</div>
              <div className="truncate text-xs text-ink-3">{persona.detail} · demo persona</div>
            </div>
          </div>
          <div className="tabular border-b border-line px-2 py-2 text-xs text-ink-3">
            Simulated school clock: {formatClock(now)} · <span className="font-semibold text-ink-2">{block.label}</span>
            {next && ` · next ${next.label} at ${formatClock(midnight + next.start * 60_000)}`}
            <span className="block">{activeSchedule().name}</span>
          </div>
          <div className="pt-1">
            <button type="button" onClick={() => setGuideOpen((g) => !g)} aria-expanded={guideOpen} className={item}>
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
            <button type="button" role="menuitem" onClick={() => actions.setPaused(!paused)} className={item}>
              {paused ? <Play className="size-[18px] shrink-0 text-ink-3" aria-hidden /> : <Pause className="size-[18px] shrink-0 text-ink-3" aria-hidden />}
              {paused ? "Resume simulation" : "Pause simulation"}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onReset();
              }}
              className={item}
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

/** Administrator navigation: five groups, each with its own pages. */
export const ADMIN_GROUPS: { id: string; label: string; short: string; icon: LucideIcon; views: View[] }[] = [
  { id: "overview", label: "Overview", short: "Overview", icon: Home, views: ["dashboard", "secure", "announcements", "chat"] },
  { id: "passes", label: "Passes and Alerts", short: "Passes", icon: ClipboardList, views: ["active-passes", "alerts"] },
  { id: "bathrooms", label: "Bathrooms and Locations", short: "Bathrooms", icon: ScanEye, views: ["bathroom-intelligence", "hallways", "cameras", "building"] },
  { id: "settings", label: "School Settings", short: "Settings", icon: SettingsIcon, views: ["preferences", "people"] },
  { id: "advanced", label: "Advanced", short: "Advanced", icon: SlidersHorizontal, views: ["advanced", "analytics", "policies", "audit-log"] },
];

const SUB_LABEL: Partial<Record<View, string>> = { dashboard: "Needs attention", "bathroom-intelligence": "Bathrooms", hallways: "Hallway cameras", building: "Building and locations", advanced: "All tools" };

export const groupFor = (v: View) => ADMIN_GROUPS.find((g) => g.views.includes(v)) ?? ADMIN_GROUPS[0];

function GroupButton({ g, active, badge, onClick, compact }: { g: (typeof ADMIN_GROUPS)[number]; active: boolean; badge?: { text: string; tone: "warn" | "crit" | "brand" }; onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={g.label}
      className={cx(
        "relative flex min-w-0 flex-col items-center justify-center gap-0.5 font-semibold transition-colors",
        compact ? "h-14 flex-1 px-0.5 text-[11px]" : "h-16 min-w-[76px] px-2.5 text-[13px]",
        active ? "text-brand-600" : "text-ink-3 hover:text-ink",
      )}
    >
      <g.icon className={compact ? "size-5" : "size-[22px]"} aria-hidden />
      {compact ? (
        <span className="max-w-full truncate">{g.short}</span>
      ) : (
        <>
          <span className="max-w-full truncate xl:hidden 2xl:inline">{g.label.replace(" and ", " & ")}</span>
          <span className="hidden max-w-full truncate xl:inline 2xl:hidden">{g.short}</span>
        </>
      )}
      {active && <span className={cx("absolute rounded-full bg-brand-600", compact ? "inset-x-3 top-0 h-[3px]" : "inset-x-3 bottom-0 h-[3px]")} aria-hidden />}
      <NavBadge badge={badge} className={cx("absolute", compact ? "right-[calc(50%-22px)] top-1.5" : "right-2 top-2")} />
    </button>
  );
}

/** Pages inside the current administrator group. */
function GroupTabs({ view, onNavigate, badges }: { view: View; onNavigate: (v: View) => void; badges: Partial<Record<View, { text: string; tone: "warn" | "crit" | "brand" }>> }) {
  const g = groupFor(view);
  if (g.views.length < 2) return null;
  return (
    <nav aria-label={`${g.label} pages`} className="mb-5 flex gap-1 overflow-x-auto border-b border-line scroll-thin">
      {g.views.map((v) => {
        const active = v === view;
        return (
          <button
            key={v}
            type="button"
            onClick={() => onNavigate(v)}
            aria-current={active ? "page" : undefined}
            className={cx(
              "relative inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap px-3 text-sm font-semibold transition-colors",
              active ? "text-brand-700" : "text-ink-3 hover:text-ink",
            )}
          >
            {SUB_LABEL[v] ?? VIEW_META[v].label}
            <NavBadge badge={badges[v]} />
            {active && <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-brand-600" aria-hidden />}
          </button>
        );
      })}
    </nav>
  );
}

const groupBadge = (g: (typeof ADMIN_GROUPS)[number], badges: Partial<Record<View, { text: string; tone: "warn" | "crit" | "brand" }>>) => {
  const list = g.views.map((v) => badges[v]).filter(Boolean) as { text: string; tone: "warn" | "crit" | "brand" }[];
  return list.find((b) => b.tone === "crit") ?? list.find((b) => b.tone === "warn") ?? list[0];
};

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
  const bathroom = mine.filter((p) => BATHROOM_IDS.includes(p.destinationId as FacilityId));
  const autoApproved = bathroom.some((p) => p.decidedBy === "policy" && p.startedAt);
  const approvedByTeacher = mine.some((p) => p.decidedBy === "teacher" && p.startedAt);
  const v = (k: string) => state.visited.includes(k);
  const chatted = state.chat.some((m) => !m.simulated && m.at >= state.sessionStart);
  const handled = state.audit.some((e) => e.at >= state.sessionStart && e.action.startsWith("alert."));
  return [
    { id: "request", label: "As the student, request a bathroom pass (it is approved automatically when there is room)", done: autoApproved || bathroom.length > 0, role: "student", view: "request-pass" },
    { id: "approve", label: "Request the library, then switch to teacher and approve it", done: approvedByTeacher, role: "teacher", view: "dashboard" },
    { id: "chat", label: "Send a message in Teacher Chat", done: chatted, role: "teacher", view: "chat" },
    { id: "see-pass", label: "Switch back to student and view the approved pass", done: v("student:pass-active"), role: "student", view: "dashboard" },
    { id: "admin", label: "As administrator, act on something in “Needs attention”", done: handled, role: "admin", view: "dashboard" },
    { id: "camera", label: "Open Bathrooms to see the simulated doorway sensors", done: v("admin:bathroom-intelligence"), role: "admin", view: "bathroom-intelligence" },
    { id: "audit", label: "Review the change history", done: v("admin:audit-log"), role: "admin", view: "audit-log" },
    { id: "return", label: "As the student, tap “I’m back” to end the pass", done: mine.some((p) => p.status === "returned"), role: "student", view: "dashboard" },
  ];
}

function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  icon: Icon,
  title,
  body,
  cancel,
  confirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  icon: LucideIcon;
  title: string;
  body: ReactNode;
  cancel: string;
  confirm: string;
}) {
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
        aria-labelledby="confirm-title"
        className="w-full max-w-md animate-fade-in rounded-2xl bg-white p-6 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <Icon className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id="confirm-title" className="font-display text-lg font-semibold text-ink">
              {title}
            </h2>
            <p className="mt-1 text-sm text-ink-2">{body}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {cancel}
          </Button>
          <Button ref={confirmRef} onClick={onConfirm} icon={Icon}>
            {confirm}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ResetDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: () => void }) {
  const session = useSession();
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      icon={RotateCcw}
      title={`Reset ${session.schoolName}?`}
      body={
        <>
          Passes, alerts, announcements, policies, the change history and settings for this demo school return to their starting state, and the school clock goes back to 10:02 AM.
          {session.mode === "server" ? " Everyone using this demo school sees the reset. Other schools are not affected." : " Other demo schools are not affected."}
        </>
      }
      cancel="Keep current data"
      confirm="Reset demo school"
    />
  );
}

function ConfirmExit({ open, demo, onClose, onConfirm }: { open: boolean; demo: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      icon={LogOut}
      title={demo ? "Switch to another school?" : "Sign out?"}
      body={demo ? "You'll go back to the school list. This demo school keeps its data, so you can come back to it." : "You'll need your email and password to sign in again."}
      cancel="Stay here"
      confirm={demo ? "Choose a school" : "Sign out"}
    />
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
  const session = useSession();
  const [resetOpen, setResetOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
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
      <div className="bg-navy-950 text-[12px] text-navy-200">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 sm:px-6 lg:px-8">
          <span className="min-w-0">
            <span className="font-semibold text-white">{session.schoolName}</span>
            <span className="tabular"> · {session.schoolCode}</span>
            {session.demo ? (
              <span className="ml-2 rounded bg-warn/90 px-1.5 py-px text-[11px] font-bold uppercase tracking-wide text-navy-950">Demo school</span>
            ) : (
              session.userName && <span className="hidden sm:inline"> · signed in as {session.userName}</span>
            )}
            {session.demo && <span className="hidden md:inline"> · fictional people, simulated sensors{session.mode === "local" ? ", saved in this browser only" : ""}</span>}
          </span>
          <span className="ml-auto flex items-center gap-3">
            <a href={siteHref("/")} className="hidden font-semibold text-white underline-offset-2 hover:underline sm:inline">
              Website
            </a>
            <button type="button" onClick={() => setExitOpen(true)} className="inline-flex items-center gap-1 font-semibold text-brand-300 underline-offset-2 hover:underline">
              <LogOut className="size-3.5" aria-hidden />
              {session.demo ? "Switch school" : "Sign out"}
            </button>
          </span>
        </div>
      </div>
      <header className="sticky top-0 z-30 border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 px-3 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center gap-2.5">
            <BrandMark className="size-9 shrink-0" />
            <span className="hidden font-display text-lg font-bold tracking-tight text-navy-900 min-[420px]:inline">RealPass</span>
          </div>
          {/* A hall monitor has their own name filter: there is no roster to search. */}
          {role !== "monitor" && (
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
          )}
          <nav aria-label="Main navigation" className="order-last -mx-3 hidden w-full border-t border-line px-3 md:flex xl:order-none xl:mx-0 xl:w-auto xl:flex-1 xl:justify-center xl:border-0 xl:px-0">
            {role === "admin" ? (
              ADMIN_GROUPS.map((g) => <GroupButton key={g.id} g={g} active={groupFor(view).id === g.id} badge={groupBadge(g, badges)} onClick={() => onNavigate(g.views[0])} />)
            ) : (
              <>
                {PRIMARY[role].map((v) => (
                  <TabButton key={v} v={v} active={v === view} badge={badges[v]} onClick={() => onNavigate(v)} />
                ))}
                <MoreMenu role={role} view={view} onNavigate={onNavigate} />
              </>
            )}
          </nav>
          <div className="ml-auto flex h-16 shrink-0 items-center gap-1 sm:gap-2 xl:ml-0">
            <NotificationBell onNavigate={onNavigate} />
            {session.canSwitchRole && (
              <>
                <div className="hidden sm:block">
                  <RoleSwitcher role={role} onChange={(r) => switchRole(r)} />
                </div>
                <div className="sm:hidden">
                  <RoleMenu role={role} onChange={(r) => switchRole(r)} />
                </div>
              </>
            )}
            {session.demo && <SimulationToggle />}
            {session.demo && <DemoMenu role={role} onGuideGo={(r, v) => switchRole(r, v)} onReset={() => setResetOpen(true)} />}
          </div>
        </div>
      </header>

      <SecureBanner view={view} onNavigate={onNavigate} />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-24 pt-6 sm:px-6 md:pb-8 lg:px-8 lg:pt-8">
        {role === "admin" && <GroupTabs view={view} onNavigate={onNavigate} badges={badges} />}
        {children}
      </main>
      <footer className="hidden border-t border-line bg-white px-6 py-3 text-center text-[11px] text-ink-3 md:block">
        {session.demo
          ? `RealPass demo school · ${session.schoolName} (${session.schoolCode}). Its people, passes, chat, alerts and camera readings are fictional and simulated${session.mode === "local" ? " in your browser" : " on the RealPass server"}. No real cameras or school systems are connected.`
          : `${session.schoolName} (${session.schoolCode}) · ${session.simMode === "hardware" ? "Bathroom counts come only from connected doorway sensors; without one, RealPass uses pass records." : ""} Pass times show how long a pass has been open, not where a student is.`}
      </footer>

      <nav aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {role === "admin" ? (
          ADMIN_GROUPS.map((g) => <GroupButton key={g.id} g={g} active={groupFor(view).id === g.id} badge={groupBadge(g, badges)} onClick={() => onNavigate(g.views[0])} compact />)
        ) : (
          <>
            {PRIMARY[role].map((v) => (
              <TabButton key={v} v={v} active={v === view} badge={badges[v]} onClick={() => onNavigate(v)} compact />
            ))}
            <MoreMenu role={role} view={view} onNavigate={onNavigate} compact />
          </>
        )}
      </nav>

      {searchOpen && role !== "monitor" && <SearchPalette role={role} onNavigate={onNavigate} viewLabels={VIEW_LABELS} onClose={closeSearch} />}

      <ResetDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={() => {
          setResetOpen(false);
          actions.reset();
        }}
      />
      <ConfirmExit
        open={exitOpen}
        demo={session.demo}
        onClose={() => setExitOpen(false)}
        onConfirm={() => {
          setExitOpen(false);
          session.exit();
        }}
      />
    </div>
  );
}

/** Shows whether the demo simulation is running, and pauses or resumes it. */
function SimulationToggle() {
  const { state, actions } = useDemo();
  const paused = state.settings.simulationPaused;
  return (
    <button
      type="button"
      onClick={() => actions.setPaused(!paused)}
      aria-pressed={paused}
      aria-label={paused ? "Simulation paused. Resume simulation" : "Simulation running. Pause simulation"}
      title={paused ? "Resume simulated activity" : "Pause simulated activity"}
      className={cx(
        "hidden h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ring-1 transition-colors lg:inline-flex xl:hidden 2xl:inline-flex",
        paused ? "bg-warn-bg text-ink ring-warn/50" : "bg-white text-ink-2 ring-line hover:text-ink",
      )}
    >
      {paused ? <Play className="size-3.5" aria-hidden /> : <span className="size-2 rounded-full bg-good-ink motion-safe:animate-pulse" aria-hidden />}
      {paused ? "Paused" : "Live demo"}
    </button>
  );
}

export function currentPeriodLabel(now: number) {
  return periodFor(now).label;
}
