"use client";

import { useEffect, useSyncExternalStore } from "react";
import { currentPassFor } from "@/lib/passes";
import { PERSONA } from "@/lib/school";
import { DemoProvider, useDemo } from "@/state/demo";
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
import { PoliciesView } from "@/views/policies";
import { SettingsView } from "@/views/settings";
import { GuidelinesView, RequestPassView, StudentDashboard, StudentHistoryView } from "@/views/student";
import { AttentionView, MyClassView, TeacherDashboard, TeacherPassesView } from "@/views/teacher";
import { InspectorProvider } from "./inspector";
import { OverlayProvider } from "./overlay";
import { AppShell, BrandMark } from "./shell";

const noopSubscribe = () => () => {};

/**
 * The prototype runs entirely in the browser (simulated clock, storage and
 * sensors), so it renders after hydration to avoid server/client mismatches.
 */
export function RealPassApp() {
  const isClient = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!isClient) return <Splash />;
  return (
    <DemoProvider>
      <OverlayProvider>
        <InspectorProvider>
          <Routed />
        </InspectorProvider>
      </OverlayProvider>
    </DemoProvider>
  );
}

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-navy-900">
      <div className="flex items-center gap-3 text-white">
        <BrandMark className="size-10" />
        <div>
          <div className="font-display text-xl font-bold">RealPass</div>
          <div className="text-xs text-navy-300">Loading the demo school…</div>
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
      ) : view === "preferences" ? (
        <SettingsView />
      ) : (
        <TeacherDashboard onNavigate={navigate} />
      );
  } else {
    const ADMIN: Partial<Record<typeof view, React.ReactNode>> = {
      "active-passes": <AdminPassesView />,
      alerts: <AlertsView />,
      announcements: <AnnouncementsView />,
      building: <BuildingView />,
      "bathroom-intelligence": <BathroomIntelligenceView />,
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
