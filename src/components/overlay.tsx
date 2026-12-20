"use client";

import { CircleCheck, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Button, cx } from "./ui";

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

type ToastTone = "good" | "info" | "warn";
interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const ToastContext = createContext<((message: string, tone?: ToastTone) => void) | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <OverlayProvider>");
  return ctx;
}

const TOAST_ICON: Record<ToastTone, LucideIcon> = { good: CircleCheck, info: Info, warn: TriangleAlert };

/* ------------------------------------------------------------------ */
/* Confirm dialogs (with optional required reason)                     */
/* ------------------------------------------------------------------ */

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  tone?: "primary" | "danger" | "success";
  /** Ask for a reason; the promise resolves with the text. */
  reason?: { label: string; placeholder?: string; required?: boolean; suggestions?: string[]; initial?: string };
}

type ConfirmResult = { ok: true; reason: string } | { ok: false };
const ConfirmContext = createContext<((o: ConfirmOptions) => Promise<ConfirmResult>) | null>(null);

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used inside <OverlayProvider>");
  return ctx;
}

export function OverlayProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seq = useRef(1);
  const toast = useCallback((message: string, tone: ToastTone = "good") => {
    const id = seq.current++;
    setToasts((t) => [...t.slice(-3), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const [pending, setPending] = useState<{ opts: ConfirmOptions; resolve: (r: ConfirmResult) => void } | null>(null);
  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<ConfirmResult>((resolve) => {
        setPending({ opts, resolve });
      }),
    [],
  );

  return (
    <ToastContext.Provider value={toast}>
      <ConfirmContext.Provider value={confirm}>
        {children}
        {pending && (
          <ConfirmDialog
            key={pending.opts.title}
            opts={pending.opts}
            onClose={(r) => {
              pending.resolve(r);
              setPending(null);
            }}
          />
        )}
        <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] md:bottom-4 flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6">
          {toasts.map((t) => {
            const Icon = TOAST_ICON[t.tone];
            return (
              <div
                key={t.id}
                role="status"
                className="pointer-events-auto flex w-full max-w-sm animate-fade-in items-start gap-3 rounded-xl bg-navy-900 px-4 py-3 text-sm text-white shadow-xl"
              >
                <Icon className={cx("mt-0.5 size-4 shrink-0", t.tone === "good" ? "text-[#7ee08f]" : t.tone === "warn" ? "text-warn" : "text-brand-300")} aria-hidden />
                <span className="min-w-0 flex-1">{t.message}</span>
                <button type="button" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="text-navy-300 hover:text-white" aria-label="Dismiss notification">
                  <X className="size-4" />
                </button>
              </div>
            );
          })}
        </div>
      </ConfirmContext.Provider>
    </ToastContext.Provider>
  );
}

function ConfirmDialog({ opts, onClose }: { opts: ConfirmOptions; onClose: (r: ConfirmResult) => void }) {
  const [reason, setReason] = useState(opts.reason?.initial ?? "");
  const needsReason = !!opts.reason && opts.reason.required !== false;
  const can = !needsReason || reason.trim().length > 0;
  const submit = () => can && onClose({ ok: true, reason: reason.trim() });
  return (
    <Modal title={opts.title} onClose={() => onClose({ ok: false })} role="alertdialog" size="sm">
      {opts.body && <div className="text-sm text-ink-2">{opts.body}</div>}
      {opts.reason && (
        <div className="mt-4">
          {opts.reason.suggestions && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {opts.reason.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setReason(s)}
                  className={cx(
                    "rounded-full border px-2.5 py-1 text-xs font-medium",
                    reason === s ? "border-brand-600 bg-brand-600 text-white" : "border-line-strong bg-white text-ink-2 hover:border-brand-300",
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <Field label={opts.reason.label} hint={needsReason ? "Required. Saved to the change history." : "Optional. Saved to the change history."}>
            <TextArea
              autoFocus
              rows={2}
              value={reason}
              placeholder={opts.reason.placeholder}
              onChange={(e) => setReason(e.target.value.slice(0, 200))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </Field>
        </div>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => onClose({ ok: false })}>
          Cancel
        </Button>
        <Button variant={opts.tone === "danger" ? "danger" : opts.tone === "success" ? "success" : "primary"} disabled={!can} onClick={submit} autoFocus={!opts.reason}>
          {opts.confirmLabel ?? "Confirm"}
        </Button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Modal & drawer                                                      */
/* ------------------------------------------------------------------ */

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export function Modal({
  title,
  description,
  onClose,
  children,
  size = "md",
  role = "dialog",
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  size?: "sm" | "md" | "lg";
  role?: "dialog" | "alertdialog";
}) {
  const id = useId();
  useEscape(onClose);
  const width = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl" }[size];
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-navy-950/40 p-4" onMouseDown={onClose}>
      <div
        role={role}
        aria-modal="true"
        aria-labelledby={id}
        className={cx("w-full animate-fade-in rounded-2xl bg-white p-6 shadow-2xl", width)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={id} className="font-display text-lg font-semibold text-ink">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm text-ink-3">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-canvas hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export function Drawer({ title, subtitle, onClose, children, footer }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const id = useId();
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-[55]">
      <div className="absolute inset-0 bg-navy-950/35" onMouseDown={onClose} aria-hidden />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="absolute inset-y-0 right-0 flex w-full max-w-[560px] animate-slide-in flex-col bg-white shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={id} className="truncate font-display text-lg font-semibold text-ink">
              {title}
            </h2>
            {subtitle && <div className="mt-0.5 text-[13px] text-ink-3">{subtitle}</div>}
          </div>
          <button type="button" onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-canvas hover:text-ink" aria-label="Close panel">
            <X className="size-5" />
          </button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <footer className="border-t border-line px-5 py-3">{footer}</footer>}
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Form controls                                                       */
/* ------------------------------------------------------------------ */

const inputBase =
  "w-full rounded-lg border border-line-strong bg-white px-3 text-base text-ink placeholder:text-ink-3 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:bg-canvas disabled:text-ink-3 sm:text-sm";

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block min-w-0", className)}>
      <span className="mb-1.5 block text-[13px] font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function TextInput({ className, ...rest }: ComponentProps<"input">) {
  return <input {...rest} className={cx(inputBase, "h-10", className)} />;
}

export function TextArea({ className, ...rest }: ComponentProps<"textarea">) {
  return <textarea {...rest} className={cx(inputBase, "resize-none py-2", className)} />;
}

export function Select({ className, children, ...rest }: ComponentProps<"select">) {
  return (
    <select {...rest} className={cx(inputBase, "h-10 pr-8", className)}>
      {children}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* Tooltip (hover and keyboard focus)                                  */
/* ------------------------------------------------------------------ */

export function Tip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <span className={cx("group/tip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 hidden w-max max-w-[240px] -translate-x-1/2 rounded-lg bg-navy-900 px-2.5 py-1.5 text-xs font-medium leading-snug text-white shadow-lg group-focus-within/tip:block group-hover/tip:block"
      >
        {label}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Tabs (in-page)                                                      */
/* ------------------------------------------------------------------ */

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { value: T; label: ReactNode; count?: number; icon?: LucideIcon }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="scroll-thin -mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-line px-1">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={cx(
              "relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-sm font-semibold transition-colors",
              active ? "text-brand-700" : "text-ink-3 hover:text-ink",
            )}
          >
            {t.icon && <t.icon className="size-4" aria-hidden />}
            {t.label}
            {t.count !== undefined && (
              <span className={cx("tabular rounded-full px-1.5 text-[11px]", active ? "bg-brand-50 text-brand-700" : "bg-canvas text-ink-3")}>{t.count}</span>
            )}
            {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-600" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

/** Small helper so pages can keep a stable list of filter chips. */
export function useFilter<T>(initial: T) {
  const [value, setValue] = useState<T>(initial);
  return useMemo(() => [value, setValue] as const, [value]);
}
