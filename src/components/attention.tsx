"use client";

import {
  ArrowLeftRight,
  CircleCheck,
  KeyRound,
  ClipboardList,
  Footprints,
  HelpCircle,
  Megaphone,
  MessagesSquare,
  Radar,
  ShieldAlert,
  Timer,
  Toilet,
  Cctv,
  Unplug,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { isAnonymousAlert } from "@/lib/ai";
import { formatClock, formatRelative } from "@/lib/format";
import { passLimitMin } from "@/lib/policy";
import { getDestination, studentName } from "@/lib/school";
import type { AlertSource, DemoState, OpsAlert } from "@/lib/types";
import { useDemo, useNow, useSession } from "@/state/demo";
import { navigateTo } from "@/state/router";
import { useInspector } from "./inspector";
import { PassCheckDialog } from "./pass-check";
import { useConfirm, useToast } from "./overlay";
import { Button, cx } from "./ui";

const MIN = 60_000;

/** Alert types that belong on the administrator's "Needs attention" list. */
const IMPORTANT: OpsAlert["type"][] = ["pass-overdue", "pass-unresolved", "return-unconfirmed", "bathroom-activity", "hallway-activity", "movement-pattern", "pass-demand", "pass-discrepancy", "area-lingering", "area-crowded", "sensor-offline", "camera-problem", "staff-report"];

export function needsAttention(state: DemoState): OpsAlert[] {
  const rank = { critical: 0, warning: 1, info: 2 };
  return state.alerts
    .filter((a) => a.status !== "resolved" && IMPORTANT.includes(a.type))
    .sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || rank[a.severity] - rank[b.severity] || b.createdAt - a.createdAt);
}

const SOURCE_LABEL: Record<AlertSource, string> = {
  "pass-records": "From pass records",
  "anonymous-sensors": "Anonymous counts · no one identified",
  "pass-requests": "From pass requests",
  staff: "Staff report",
  system: "System",
};

const TYPE_ICON: Partial<Record<OpsAlert["type"], LucideIcon>> = {
  "pass-overdue": Timer,
  "pass-unresolved": Timer,
  "return-unconfirmed": UserCheck,
  "bathroom-activity": Toilet,
  capacity: Toilet,
  "occupancy-unreliable": Toilet,
  "hallway-activity": Footprints,
  "movement-pattern": Radar,
  "pass-demand": ClipboardList,
  "pass-discrepancy": ArrowLeftRight,
  "area-lingering": Cctv,
  "area-crowded": Users,
  "sensor-offline": Unplug,
  "camera-problem": Cctv,
  "staff-report": Megaphone,
};

function AlertIcon({ type }: { type: OpsAlert["type"] }) {
  const I = TYPE_ICON[type] ?? ShieldAlert;
  return <I className="size-5" aria-hidden />;
}

/** Pass alerts read live ("8 minutes overdue" keeps counting). */
export function alertDetail(a: OpsAlert, state: DemoState, now: number): string {
  if ((a.type === "pass-overdue" || a.type === "pass-unresolved") && a.passId) {
    const p = state.passes.find((x) => x.id === a.passId);
    if (p?.status === "active" && p.startedAt) {
      const over = Math.max(1, Math.floor((now - p.startedAt) / MIN - passLimitMin(p, state.settings)));
      const k = getDestination(p.destinationId).kind;
      return `${studentName(p.studentId)}'s ${k === "office" ? "main office" : k} pass is ${over} ${over === 1 ? "minute" : "minutes"} overdue.`;
    }
  }
  return a.detail;
}

const SEV_STYLE = {
  critical: { ring: "border-crit/40", icon: "bg-crit-bg text-crit-ink" },
  warning: { ring: "border-warn/60", icon: "bg-warn-bg text-warn-ink" },
  info: { ring: "border-line", icon: "bg-brand-50 text-brand-600" },
};

export function AttentionCard({ alert, showHistory = false }: { alert: OpsAlert; showHistory?: boolean }) {
  const session = useSession();
  const { state, actions } = useDemo();
  const now = useNow();
  const inspector = useInspector();
  const confirm = useConfirm();
  const toast = useToast();
  const [why, setWhy] = useState(false);
  const [history, setHistory] = useState(false);
  const [checking, setChecking] = useState(false);
  const sev = SEV_STYLE[alert.severity];
  const resolved = alert.status === "resolved";
  const askedStaff = alert.history.some((h) => h.note === "Asked staff to check in Teacher Chat");

  const next = nextAction(alert);
  const runNext = () => {
    if (!next) return;
    switch (next.kind) {
      case "pass":
        inspector.open({ kind: "pass", id: alert.passId! });
        break;
      case "verify":
        actions.verify(alert.passId!);
        toast("Return confirmed");
        break;
      case "ask":
        actions.askStaffToCheck(alert.id);
        toast("Posted in Teacher Chat. Someone nearby will check.");
        break;
      case "resume":
        actions.updateSettings({ cameraFeedRunning: true });
        toast("Simulated sensors resumed");
        break;
      case "view":
        navigateTo(next.view);
        break;
    }
  };

  const resolve = async () => {
    const r = await confirm({
      title: "Resolve alert",
      body: "Add a short note about what happened. It's kept with the alert and in the change history.",
      confirmLabel: "Resolve",
      tone: "success",
      reason: {
        label: "What happened?",
        required: true,
        suggestions: isAnonymousAlert(alert) || alert.type === "bathroom-activity" || alert.type === "pass-discrepancy" || alert.type === "area-lingering" ? ["Staff went to look, nothing wrong", "Hallway was busy at passing time", "Asked a teacher to stay at the door"] : alert.type === "staff-report" ? ["Talked with the hall monitor", "Went to look, nothing wrong", "Maintenance is on it"] : ["Checked with the teacher", "Student is back in class", "Student was with the nurse"],
      },
    });
    if (r.ok) {
      actions.alertAction(alert.id, "resolve", { note: r.reason });
      toast("Alert resolved");
    }
  };

  return (
    <article className={cx("rounded-2xl border bg-white p-4 sm:p-5", resolved ? "border-line opacity-80" : sev.ring)} aria-label={alert.title}>
      <div className="flex items-start gap-3">
        <span className={cx("grid size-10 shrink-0 place-items-center rounded-xl", resolved ? "bg-canvas text-ink-3" : sev.icon)}>
          <AlertIcon type={alert.type} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h3 className="font-semibold text-ink">{alert.title}</h3>
            <time className="text-xs text-ink-3" dateTime={new Date(alert.createdAt).toISOString()}>
              {formatClock(alert.createdAt)} · {formatRelative(alert.createdAt, now)}
            </time>
          </div>
          <p className="mt-0.5 text-[15px] text-ink-2">{alertDetail(alert, state, now)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
            {alert.source && <span>{SOURCE_LABEL[alert.source]}</span>}
            {(alert.source === "anonymous-sensors" || alert.source === "pass-requests") && <span className="rounded-full bg-canvas px-2 py-0.5 font-medium">{session.demo ? "Simulated AI" : "Automatic check"}</span>}
            {alert.status === "acknowledged" && <span className="font-medium text-ink-2">{askedStaff ? "Staff asked to check" : "Acknowledged"}</span>}
            {resolved && <span className="font-medium text-good-ink">Resolved{alert.resolutionNote ? ` · ${alert.resolutionNote}` : ""}</span>}
          </div>
          {why && alert.why && <p className="mt-2 rounded-xl bg-canvas px-3 py-2 text-[13px] text-ink-2">{alert.why}</p>}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!resolved && next && !(next.kind === "ask" && askedStaff) && (
              <Button size="sm" icon={next.icon} onClick={runNext}>
                {next.label}
              </Button>
            )}
            {!resolved && (alert.type === "pass-discrepancy" || alert.type === "area-lingering") && (
              <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setChecking(true)}>
                Check a pass code
              </Button>
            )}
            {!resolved && alert.status === "open" && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  actions.alertAction(alert.id, "acknowledge");
                  toast("Acknowledged");
                }}
              >
                Acknowledge
              </Button>
            )}
            {!resolved && (
              <Button size="sm" variant="secondary" icon={CircleCheck} onClick={resolve}>
                Resolve
              </Button>
            )}
            {alert.why && (
              <button type="button" onClick={() => setWhy((w) => !w)} aria-expanded={why} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-brand-700 hover:bg-brand-50">
                <HelpCircle className="size-4" aria-hidden /> {why ? "Hide why" : "Why am I seeing this?"}
              </button>
            )}
            {showHistory && (
              <button type="button" onClick={() => setHistory((h) => !h)} aria-expanded={history} className="inline-flex h-8 items-center rounded-lg px-2 text-[13px] font-medium text-ink-3 hover:bg-canvas hover:text-ink">
                {history ? "Hide history" : "History"}
              </button>
            )}
          </div>
          {history && (
            <ol className="mt-3 space-y-1.5 border-l border-line pl-3 text-[13px]">
              {alert.history.map((h, i) => (
                <li key={i}>
                  <span className="tabular text-ink-3">{formatClock(h.at)}</span> <span className="font-medium text-ink">{h.action}</span>
                  <span className="text-ink-3">
                    {" "}
                    · {h.by}
                    {h.note ? ` · ${h.note}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      {checking && <PassCheckDialog onClose={() => setChecking(false)} />}
    </article>
  );
}

type Next =
  | { kind: "pass" | "verify" | "ask" | "resume"; label: string; icon: LucideIcon }
  | { kind: "view"; label: string; icon: LucideIcon; view: Parameters<typeof navigateTo>[0] };

function nextAction(a: OpsAlert): Next | null {
  switch (a.type) {
    case "pass-overdue":
    case "pass-unresolved":
      return a.passId ? { kind: "pass", label: "Check on pass", icon: Timer } : null;
    case "staff-report":
      return a.passId ? { kind: "pass", label: "Open the pass", icon: ClipboardList } : null;
    case "return-unconfirmed":
      return a.passId ? { kind: "verify", label: "Confirm return", icon: UserCheck } : null;
    case "bathroom-activity":
    case "hallway-activity":
    case "movement-pattern":
    case "pass-discrepancy":
    case "area-lingering":
    case "area-crowded":
      return { kind: "ask", label: "Ask staff to check", icon: MessagesSquare };
    case "pass-demand":
    case "capacity":
    case "occupancy-unreliable":
      return { kind: "view", label: a.type === "occupancy-unreliable" ? "Correct occupancy" : "View bathrooms", icon: Toilet, view: "bathroom-intelligence" };
    case "closure":
      return { kind: "view", label: "Open building settings", icon: ClipboardList, view: "building" };
    case "sensor-offline":
    case "camera-problem":
      return { kind: "view", label: "Open cameras and sensors", icon: Cctv, view: "cameras" };
    case "feed-paused":
      return { kind: "resume", label: "Resume sensors", icon: CircleCheck };
    default:
      return null;
  }
}
