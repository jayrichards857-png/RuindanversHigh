"use client";

import {
  TriangleAlert,
  Ban,
  CircleCheck,
  CircleDot,
  Clock3,
  Hourglass,
  Activity,
  ShieldQuestionMark,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { hashString } from "@/lib/random";
import type { PassDisplayStatus } from "@/lib/passes";
import type { CongestionLevel, FloorId } from "@/lib/types";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/* ------------------------------- Layout ------------------------------- */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5 text-sm font-medium text-ink-3">{eyebrow}</div>}
        <h1 className="font-display text-[28px] font-bold leading-tight tracking-[-0.01em] text-ink">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-[15px] text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  subtitle,
  action,
  children,
  className,
  bodyClassName,
  icon: Icon,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  icon?: LucideIcon;
}) {
  return (
    <section
      className={cx(
        "min-w-0 rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgba(16,37,79,0.05)]",
        className,
      )}
    >
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-4">
          <div className="flex min-w-0 items-start gap-2.5">
            {Icon && (
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <Icon className="size-4" aria-hidden />
              </span>
            )}
            <div className="min-w-0">
              {title && <h2 className="font-display text-[15px] font-semibold text-ink">{title}</h2>}
              {subtitle && <p className="mt-0.5 text-[13px] text-ink-3">{subtitle}</p>}
            </div>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cx("px-5 pb-5", title || action ? "pt-4" : "pt-5", bodyClassName)}>{children}</div>
    </section>
  );
}

/* ------------------------------- Buttons ------------------------------ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "success" | "navy";
type ButtonSize = "sm" | "md" | "lg";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 shadow-sm",
  navy: "bg-navy-800 text-white hover:bg-navy-900 shadow-sm",
  secondary: "border border-line-strong bg-white text-ink hover:bg-canvas",
  ghost: "text-ink-2 hover:bg-canvas hover:text-ink",
  danger: "border border-crit/30 bg-white text-crit-ink hover:bg-crit-bg",
  success: "bg-good-ink text-white hover:bg-[#005a0d] shadow-sm",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5",
  md: "h-10 px-4 text-sm gap-2",
  lg: "h-12 px-5 text-[15px] gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  icon: Icon,
  className,
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize; icon?: LucideIcon }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
    >
      {Icon && <Icon className={size === "sm" ? "size-3.5" : "size-4"} aria-hidden />}
      {children}
    </button>
  );
}

/* ------------------------------- Badges ------------------------------- */

export type Tone = "neutral" | "brand" | "good" | "warn" | "crit" | "navy" | "muted";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-canvas text-ink-2 border-line",
  muted: "bg-white text-ink-3 border-line",
  brand: "bg-brand-50 text-brand-700 border-brand-100",
  good: "bg-good-bg text-good-ink border-good/20",
  warn: "bg-warn-bg text-warn-ink border-warn/40",
  crit: "bg-crit-bg text-crit-ink border-crit/25",
  navy: "bg-navy-800 text-white border-navy-800",
};

export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold",
        toneClasses[tone],
        className,
      )}
    >
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

export const LEVEL_META: Record<CongestionLevel, { label: string; tone: Tone; icon: LucideIcon; color: string }> = {
  normal: { label: "Normal", tone: "good", icon: CircleCheck, color: "var(--color-good)" },
  busy: { label: "Busy", tone: "warn", icon: Activity, color: "var(--color-warn)" },
  congested: { label: "Congested", tone: "crit", icon: TriangleAlert, color: "var(--color-crit)" },
};

export function LevelBadge({ level, className }: { level: CongestionLevel; className?: string }) {
  const m = LEVEL_META[level];
  return (
    <Badge tone={m.tone} icon={m.icon} className={className}>
      {m.label}
    </Badge>
  );
}

export const PASS_STATUS_META: Record<PassDisplayStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  pending: { label: "Pending", tone: "warn", icon: Hourglass },
  active: { label: "Approved · Active", tone: "good", icon: CircleDot },
  overdue: { label: "Overdue", tone: "crit", icon: Clock3 },
  returned: { label: "Returned", tone: "neutral", icon: CircleCheck },
  unverified: { label: "Return unverified", tone: "warn", icon: ShieldQuestionMark },
  denied: { label: "Denied", tone: "crit", icon: CircleX },
  expired: { label: "Expired", tone: "muted", icon: Clock3 },
  cancelled: { label: "Cancelled", tone: "muted", icon: Ban },
};

export function PassStatusBadge({ status }: { status: PassDisplayStatus }) {
  const m = PASS_STATUS_META[status];
  return (
    <Badge tone={m.tone} icon={m.icon}>
      {m.label}
    </Badge>
  );
}

/* ------------------------------- Figures ------------------------------ */

export function StatTile({
  label,
  value,
  sub,
  icon: Icon,
  tone = "brand",
  emphasis,
  className,
}: {
  className?: string;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  tone?: "brand" | "good" | "warn" | "crit" | "navy";
  emphasis?: boolean;
}) {
  const iconTone = {
    brand: "bg-brand-50 text-brand-600",
    good: "bg-good-bg text-good-ink",
    warn: "bg-warn-bg text-warn-ink",
    crit: "bg-crit-bg text-crit-ink",
    navy: "bg-navy-800 text-white",
  }[tone];
  return (
    <div
      className={cx(
        "min-w-0 rounded-2xl border bg-surface p-4 shadow-[0_1px_2px_rgba(16,37,79,0.05)]",
        emphasis ? "border-crit/40" : "border-line",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">{label}</span>
        {Icon && (
          <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg", iconTone)}>
            <Icon className="size-4" aria-hidden />
          </span>
        )}
      </div>
      <div className="mt-1 font-display text-[30px] font-bold leading-none tracking-tight text-ink">{value}</div>
      {sub && <div className="mt-2 text-[13px] text-ink-3">{sub}</div>}
    </div>
  );
}

/**
 * Utilization meter: the fill carries severity, the track is a lighter step
 * of the same hue, and threshold ticks mark busy / congested.
 */
export function Meter({
  value,
  level,
  busyPct,
  congestedPct,
  label,
  size = "md",
}: {
  value: number;
  level: CongestionLevel;
  busyPct: number;
  congestedPct: number;
  label: string;
  size?: "sm" | "md";
}) {
  const track = { normal: "bg-good/15", busy: "bg-warn/25", congested: "bg-crit/15" }[level];
  const fill = { normal: "bg-good", busy: "bg-warn", congested: "bg-crit" }[level];
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cx("relative w-full rounded-full", track, size === "sm" ? "h-1.5" : "h-2.5")}
    >
      <div className={cx("h-full rounded-full transition-[width] duration-700", fill)} style={{ width: `${clamped}%` }} />
      {[busyPct, congestedPct].map((t) => (
        <span
          key={t}
          aria-hidden
          className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-white"
          style={{ left: `calc(${t}% - 1px)` }}
        />
      ))}
    </div>
  );
}

const AVATAR_TINTS = [
  "bg-[#dbe7fe] text-[#1a50b8]",
  "bg-[#e2e8f5] text-[#28457f]",
  "bg-[#e6eefc] text-[#10254f]",
  "bg-[#dfe9f7] text-[#1a3366]",
  "bg-[#e9e7fb] text-[#3d2fa0]",
];

export function Avatar({ first, last, size = "md" }: { first: string; last: string; size?: "sm" | "md" | "lg" }) {
  const tint = AVATAR_TINTS[hashString(first + last) % AVATAR_TINTS.length];
  const dims = { sm: "size-7 text-[11px]", md: "size-9 text-xs", lg: "size-12 text-sm" }[size];
  return (
    <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-full font-semibold", tint, dims)}>
      {first[0]}
      {last[0]}
    </span>
  );
}

/* ------------------------------- Controls ----------------------------- */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
}: {
  options: { value: T; label: ReactNode; icon?: LucideIcon }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="scroll-thin inline-flex max-w-full overflow-x-auto rounded-xl border border-line bg-canvas p-1">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cx(
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-colors",
              size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]",
              active ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink",
            )}
          >
            {o.icon && <o.icon className="size-3.5" aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-[13px] text-ink-3">{description}</span>}
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="h-6 w-11 rounded-full bg-line-strong transition-colors peer-checked:bg-brand-600 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-500" />
        <span className="absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

export function NumberStepper({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  label,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  label: string;
  disabled?: boolean;
}) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  return (
    <div className="inline-flex items-center rounded-lg border border-line-strong bg-white" role="group" aria-label={label}>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center text-lg font-semibold text-ink-2 hover:bg-canvas disabled:opacity-40"
        onClick={() => set(value - step)}
        disabled={disabled || value <= min}
        aria-label={`Decrease ${label}`}
      >
        −
      </button>
      <span className="tabular min-w-[4.5rem] text-center text-sm font-semibold text-ink">
        {value}
        {suffix ? ` ${suffix}` : ""}
      </span>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center text-lg font-semibold text-ink-2 hover:bg-canvas disabled:opacity-40"
        onClick={() => set(value + step)}
        disabled={disabled || value >= max}
        aria-label={`Increase ${label}`}
      >
        +
      </button>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line-strong bg-canvas/60 px-6 py-8 text-center">
      <span className="grid size-10 place-items-center rounded-full bg-white text-ink-3 ring-1 ring-line">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="mt-3 text-sm font-semibold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[13px] text-ink-3">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const FLOOR_COLORS = ["var(--color-floor-1)", "var(--color-floor-2)", "var(--color-floor-3)", "#7c5cd6", "#c2417c", "#5b6b7f", "#8a6d1f"];
/** A school can have any number of floors. After seven the colors repeat; the name is always next to it. */
export const floorColor = (floor: FloorId) => FLOOR_COLORS[(Math.max(1, floor) - 1) % FLOOR_COLORS.length];

export function FloorDot({ floor, className }: { floor: FloorId; className?: string }) {
  return <span aria-hidden className={cx("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ backgroundColor: floorColor(floor) }} />;
}
