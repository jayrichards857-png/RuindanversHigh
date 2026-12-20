"use client";

import { ArrowRight, Building2, CalendarClock, ChartColumn, FileClock, FlaskConical, GitBranch, Lock, Scale, UserCheck, Users, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/ui";
import type { View } from "@/lib/types";
import { openSection } from "@/state/prefill";
import { navigateTo } from "@/state/router";

interface Tool {
  title: string;
  description: string;
  icon: LucideIcon;
  view: View;
  section?: string;
}

const GROUPS: { title: string; tools: Tool[] }[] = [
  {
    title: "Reports and records",
    tools: [
      { title: "Reports", description: "Pass trends, busiest times and bathroom use. Download as CSV.", icon: ChartColumn, view: "analytics" },
      { title: "Change history", description: "Every staff action and settings change, with who, when and why. It can't be edited.", icon: FileClock, view: "audit-log" },
    ],
  },
  {
    title: "Detailed pass rules",
    tools: [
      { title: "Detailed policies", description: "School-wide, period and grade rules in one place.", icon: Scale, view: "policies", section: "school" },
      { title: "Student exceptions", description: "Extra time, more passes or a different approval rule for one student.", icon: UserCheck, view: "policies", section: "individual" },
      { title: "Which rule applies?", description: "Pick a student and destination to see exactly which rule sets the time limit.", icon: GitBranch, view: "policies", section: "inheritance" },
      { title: "Preview changes", description: "Try a rule change on recent days before you save it.", icon: FlaskConical, view: "policies", section: "simulator" },
    ],
  },
  {
    title: "School setup",
    tools: [
      { title: "Permissions", description: "What teachers, substitutes and office staff are allowed to do.", icon: Users, view: "preferences", section: "permissions" },
      { title: "Bell schedules", description: "Period times, alternate schedules and which days use them.", icon: CalendarClock, view: "preferences", section: "schedules" },
      { title: "Privacy and data", description: "How long records are kept and what the cameras may and may not do.", icon: Lock, view: "preferences", section: "privacy" },
      { title: "Floors, destinations and classrooms", description: "Add or edit destinations and room details.", icon: Building2, view: "building" },
    ],
  },
];

/** Tools most administrators use rarely, grouped and explained in plain language. */
export function AdvancedView() {
  return (
    <>
      <PageHeader title="Advanced" description="Detailed tools you won't need every day. Everything here is also reachable from search." />
      <div className="space-y-8">
        {GROUPS.map((g) => (
          <section key={g.title} aria-labelledby={`adv-${g.title}`}>
            <h2 id={`adv-${g.title}`} className="mb-3 font-display text-lg font-semibold text-ink">
              {g.title}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {g.tools.map((t) => (
                <li key={t.title}>
                  <button
                    type="button"
                    onClick={() => {
                      if (t.section) openSection(t.view, t.section);
                      navigateTo(t.view);
                    }}
                    className="group flex h-full w-full flex-col rounded-2xl border border-line bg-white p-4 text-left transition-colors hover:border-brand-300 focus-visible:border-brand-600"
                  >
                    <span className="mb-3 grid size-10 place-items-center rounded-xl bg-canvas text-ink-2 group-hover:bg-brand-50 group-hover:text-brand-700">
                      <t.icon className="size-5" aria-hidden />
                    </span>
                    <span className="font-semibold text-ink">{t.title}</span>
                    <span className="mt-1 flex-1 text-[13px] text-ink-3">{t.description}</span>
                    <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-brand-700">
                      Open <ArrowRight className="size-3.5" aria-hidden />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
