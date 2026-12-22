"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { isDemoCode, type DemoCode } from "@/lib/demo-schools";
import { currentPassFor } from "@/lib/passes";
import { PERSONA } from "@/lib/school";
import type { Role } from "@/lib/types";
import type { Snapshot } from "@/server/snapshot";
import { api, LocalDemoProvider, ServerDemoProvider, useDemo } from "@/state/demo";
import { useView } from "@/state/router";
import { AdminDashboard, AdminPassesView } from "@/views/admin";
import { AlertsView } from "@/views/alerts";
import { AnalyticsView } from "@/views/analytics";
import { AdvancedView } from "@/views/advanced";
import { AnnouncementsView } from "@/views/announcements";
import { AuditLogView } from "@/views/audit";
import { BathroomIntelligenceView } from "@/views/bathrooms";
import { BuildingView } from "@/views/building";
import { ChatView } from "@/views/chat";
import { CamerasView } from "@/views/cameras";
import { HallwaysView } from "@/views/hallways";
import { SecureView } from "@/views/secure";
import { MonitorView } from "@/views/monitor";
import { PeopleView } from "@/views/people";
import { PoliciesView } from "@/views/policies";
import { SettingsView } from "@/views/settings";
import { GuidelinesView, RequestPassView, StudentDashboard, StudentHistoryView } from "@/views/student";
import { AttentionView, MyClassView, TeacherDashboard, TeacherPassesView } from "@/views/teacher";
import { TwoStepOnly } from "./account";
import { InspectorProvider } from "./inspector";
import { OverlayProvider } from "./overlay";
import { SchoolPicker } from "./school-picker";
import { AppShell, BrandMark } from "./shell";

const noopSubscribe = () => () => {};

/** The static export has no server, so it runs demo schools in the browser. */
const STATIC = process.env.REALPASS_LINKS === "static";
const LAST_CHOICE = "realpass-preview:last";

type Gate =
  | { kind: "loading" }
  | { kind: "picker"; message?: string; school?: string }
  /** Signed in, but the school requires two-step sign-in first. */
  | { kind: "two-step" }
  | { kind: "server"; snapshot: Snapshot }
  | { kind: "local"; code: DemoCode; role: Role; resume?: boolean };

/**
 * Entry point for the app. Shows the school picker until someone opens a
 * school, then renders that school's screens. With a server, the school's
 * records live in the database; in the offline preview they live in this
 * browser.
 */
export function RealPassApp() {
  const isClient = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!isClient) return <Splash />;
  return <Gatekeeper />;
}

function readLastChoice(): Gate {
  try {
    const raw = window.localStorage.getItem(LAST_CHOICE);
    if (raw) {
      const v = JSON.parse(raw) as { code: string; role: Role };
      if (isDemoCode(v.code) && ["student", "teacher", "monitor", "admin"].includes(v.role)) return { kind: "local", code: v.code, role: v.role, resume: true };
    }
  } catch {
    /* no saved choice */
  }
  return { kind: "picker" };
}

function Gatekeeper() {
  const [demos, setDemos] = useState(true);
  const [gate, setGate] = useState<Gate>(() => (STATIC ? readLastChoice() : { kind: "loading" }));

  const loadServer = useCallback(async (message?: string): Promise<string | null> => {
    try {
      const r = await api<{ snapshot: Snapshot }>("/api/state");
      if (r.ok) {
        setGate({ kind: "server", snapshot: r.data.snapshot });
        return null;
      }
      if (r.data.code === "two-step-setup") {
        setGate({ kind: "two-step" });
        return null;
      }
      setGate({ kind: "picker", message: r.status === 401 ? message : (r.data.error ?? "Something went wrong loading your school.") });
      return r.status === 401 ? null : (r.data.error ?? "Something went wrong.");
    } catch {
      setGate({ kind: "picker", message: "Couldn't reach the RealPass server. Check your connection and try again." });
      return "Couldn't reach the RealPass server.";
    }
  }, []);

  useEffect(() => {
    if (STATIC) return;
    let live = true;
    // Ask who is signed in first, so a visitor with no session isn't an error.
    void api<{ signedIn: boolean; demoSchools: boolean }>("/api/session")
      .then(async (r) => {
        if (!live) return;
        if (!r.ok) return setGate({ kind: "picker", message: r.data.error ?? "Something went wrong. Please try again." });
        setDemos(r.data.demoSchools);
        if (!r.data.signedIn) return setGate({ kind: "picker" });
        if (live) await loadServer();
      })
      .catch(() => live && setGate({ kind: "picker", message: "Couldn't reach the RealPass server. Check your connection and try again." }));
    return () => {
      live = false;
    };
  }, [loadServer]);

  const openDemo = useCallback(
    async (code: DemoCode, role: Role): Promise<string | null> => {
      if (STATIC) {
        try {
          window.localStorage.setItem(LAST_CHOICE, JSON.stringify({ code, role }));
        } catch {
          /* fine: the choice just isn't remembered */
        }
        setGate({ kind: "local", code, role });
        return null;
      }
      try {
        const r = await api("/api/demo/enter", { code, role });
        if (!r.ok) return r.data.error ?? "Couldn't open that demo school.";
      } catch {
        return "Couldn't reach the RealPass server.";
      }
      return loadServer();
    },
    [loadServer],
  );

  const exit = useCallback((message?: string, school?: string) => {
    if (STATIC) {
      try {
        window.localStorage.removeItem(LAST_CHOICE);
      } catch {
        /* ignore */
      }
    }
    window.scrollTo(0, 0);
    setGate({ kind: "picker", message, school });
  }, []);

  if (gate.kind === "loading") return <Splash />;
  if (gate.kind === "picker")
    return <SchoolPicker mode={STATIC ? "local" : "server"} demos={demos} message={gate.message} school={gate.school} onDemo={openDemo} onSignedIn={() => void loadServer()} />;

  if (gate.kind === "two-step")
    return (
      <OverlayProvider>
        <TwoStepRequired onDone={() => void loadServer()} onSignOut={() => void api("/api/auth/logout", {}).finally(() => exit())} />
      </OverlayProvider>
    );

  const app = (
    <OverlayProvider>
      <InspectorProvider>
        <Routed />
      </InspectorProvider>
    </OverlayProvider>
  );
  if (gate.kind === "local")
    return (
      <LocalDemoProvider key={gate.code} code={gate.code} role={gate.role} resume={gate.resume} onExit={exit}>
        {app}
      </LocalDemoProvider>
    );
  return (
    <ServerDemoProvider key={`${gate.snapshot.session.schoolId}:${gate.snapshot.session.email}`} initial={gate.snapshot} onExit={(m) => exit(m, m && !gate.snapshot.session.demo ? gate.snapshot.session.schoolCode : undefined)}>
      {app}
    </ServerDemoProvider>
  );
}

function TwoStepRequired({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  return (
    <div className="min-h-screen bg-canvas px-4 py-10">
      <main className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold text-navy-900">RealPass</span>
          <button type="button" onClick={onSignOut} className="ml-auto text-sm font-semibold text-ink-2 hover:text-ink">
            Sign out
          </button>
        </div>
        <div>
          <h1 className="font-display text-2xl font-bold text-ink">One more step to keep your school safe</h1>
          <p className="mt-1 text-[15px] text-ink-2">Your school requires two-step sign-in for your role. It takes about two minutes, and you&apos;ll need your phone.</p>
        </div>
        <TwoStepOnly onDone={onDone} />
      </main>
    </div>
  );
}

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-navy-900">
      <div className="flex items-center gap-3 text-white">
        <BrandMark className="size-10" />
        <div>
          <div className="font-display text-xl font-bold">RealPass</div>
          <div className="text-xs text-navy-300">Loading…</div>
        </div>
      </div>
    </div>
  );
}

function Routed() {
  const { state, actions } = useDemo();
  const role = state.role;
  const [view, navigate] = useView(role);
  const hasActivePass = currentPassFor(state, PERSONA.studentId)?.status === "active";

  // Record what the tester has seen so the demo guide can check steps off.
  useEffect(() => {
    actions.visit(`${role}:${view}`);
    if (view === "dashboard" && hasActivePass && role !== "teacher") actions.visit(`${role}:pass-active`);
  }, [role, view, hasActivePass, actions]);

  let content: React.ReactNode;
  if (role === "student") {
    content =
      view === "request-pass" ? (
        <RequestPassView onNavigate={navigate} />
      ) : view === "pass-history" ? (
        <StudentHistoryView onNavigate={navigate} />
      ) : view === "guidelines" ? (
        <GuidelinesView onNavigate={navigate} />
      ) : view === "preferences" ? (
        <SettingsView />
      ) : (
        <StudentDashboard onNavigate={navigate} />
      );
  } else if (role === "teacher") {
    content =
      view === "active-passes" ? (
        <TeacherPassesView />
      ) : view === "attention" ? (
        <AttentionView />
      ) : view === "my-class" ? (
        <MyClassView />
      ) : view === "chat" ? (
        <ChatView />
      ) : view === "secure" ? (
        <SecureView />
      ) : view === "preferences" ? (
        <SettingsView />
      ) : (
        <TeacherDashboard onNavigate={navigate} />
      );
  } else if (role === "monitor") {
    content = view === "preferences" ? <SettingsView /> : view === "secure" ? <SecureView /> : <MonitorView />;
  } else {
    const ADMIN: Partial<Record<typeof view, React.ReactNode>> = {
      "active-passes": <AdminPassesView />,
      alerts: <AlertsView />,
      announcements: <AnnouncementsView />,
      building: <BuildingView />,
      "bathroom-intelligence": <BathroomIntelligenceView />,
      hallways: <HallwaysView onNavigate={navigate} />,
      cameras: <CamerasView />,
      secure: <SecureView />,
      people: <PeopleView />,
      chat: <ChatView />,
      analytics: <AnalyticsView />,
      advanced: <AdvancedView />,
      policies: <PoliciesView />,
      "audit-log": <AuditLogView />,
      preferences: <SettingsView />,
    };
    content = ADMIN[view] ?? <AdminDashboard onNavigate={navigate} />;
  }

  return (
    <AppShell role={role} view={view} onNavigate={navigate}>
      <div key={`${role}:${view}`} className="animate-fade-in">
        {content}
      </div>
    </AppShell>
  );
}
