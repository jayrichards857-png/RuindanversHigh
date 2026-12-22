import type { Metadata } from "next";
import { SiteHeader } from "@/site/header";
import { CheckList, Container, FinalCta, Screenshot, SectionHeading } from "@/site/ui";

export const metadata: Metadata = {
  title: "Platform · RealPass",
  description: "Digital passes, automatic bathroom approvals, occupancy and congestion monitoring, staff dashboards, overdue alerts, hallway monitoring, reporting and administrator controls.",
};

const SECTIONS: { id: string; eyebrow: string; title: string; body: string; points: string[]; shot: { file: string; alt: string } }[] = [
  {
    id: "passes",
    eyebrow: "Digital passes",
    title: "A pass students can't lose and staff can check",
    body: "Students pick where they're going and why. The pass shows the destination, a timer and a 4-digit pass code. Staff in the hallway can check that code against pass records in seconds.",
    points: ["Bathroom, nurse, office, library, counseling and any destination you add", "Urgent requests skip ordinary limits", "Approved accommodations apply automatically", "Students tap “I'm back” and teachers confirm the return"],
    shot: { file: "pass.jpg", alt: "A student's active digital pass on a phone, with destination, time remaining and pass code." },
  },
  {
    id: "auto",
    eyebrow: "Automatic bathroom approval",
    title: "Approved in a second when there's room",
    body: "RealPass checks school rules first, then compares the doorway count with the bathroom's limit. When there's room the pass starts right away; when the bathroom is full the student is told and the teacher can decide.",
    points: [
      "On or off for the whole school, and per bathroom",
      "Choose what happens when a bathroom is full: teacher decides, or the student waits",
      "Unreliable or missing counts never count as empty; you pick the safe fallback",
      "Staff can approve over the limit with a reason, saved in the change history",
    ],
    shot: { file: "auto-settings.jpg", alt: "Automatic bathroom approval settings: on/off, when the bathroom is full, when the sensor count is unsure, sensor accuracy needed, and staff override." },
  },
  {
    id: "occupancy",
    eyebrow: "Occupancy and congestion",
    title: "How full each bathroom is, and how sure we are",
    body: "Anonymous entry and exit counts become an estimate of how many people are inside. Each estimate shows its sensor accuracy, so nobody acts on a number that isn't trustworthy.",
    points: ["Busy and congested levels you set per school", "People-inside limit for every bathroom", "Correct a count after a staff walkthrough", "Pause a sensor during maintenance"],
    shot: { file: "bathrooms.jpg", alt: "Bathrooms table with availability, active passes, estimated people inside, sensor accuracy and status for seven bathrooms, separated into boys', girls' and all-gender." },
  },
  {
    id: "dashboards",
    eyebrow: "Staff dashboards",
    title: "Teachers see their class. The office sees the school.",
    body: "Teachers get requests that need them, who is out and for how long. Administrators start with a short list of what needs attention right now, each with a reason and a next step.",
    points: ["One-tap approve and deny", "Teacher Chat for “can someone check the 2nd-floor hallway?”", "Announcements to students, staff or everyone", "Works on phones, tablets and classroom computers"],
    shot: { file: "admin.jpg", alt: "Administrator overview listing alerts that need attention, each with a reason and suggested action." },
  },
  {
    id: "alerts",
    eyebrow: "Overdue and follow-up alerts",
    title: "Reminders first. Follow-up only when needed.",
    body: "Students get a reminder before time runs out. If a pass goes overdue the teacher hears first; if it's still unresolved, administrators get a follow-up alert. Staff can pause alerts for a pass with a known reason.",
    points: ["Timing set by the school", "Every alert explains why it appeared", "Resolve with a short note, kept in the record", "Elapsed time is never treated as proof of misconduct"],
    shot: { file: "alerts.jpg", alt: "Alerts page with an overdue pass alert and a bathroom alert, each with actions." },
  },
  {
    id: "hallways",
    eyebrow: "Hallway monitoring",
    title: "Spot traffic that passes don't explain",
    body: "When doorway counts are well above normal but bathroom passes aren't, RealPass raises a reviewable alert so a staff member can look in. It never says who was there, and staff can check any student's pass code on the spot.",
    points: ["Anonymous counts from public hallways only", "No cameras in bathrooms or at their entrances, no facial recognition, no biometrics", "Alerts suggest a place to check, never a person to blame", "Unmonitored areas are never shown as monitored"],
    shot: { file: "hallways.jpg", alt: "Simulated first-floor hallway and stairwell cameras, drawn rather than filmed: anonymous figures and how many people are in each area." },
  },
  {
    id: "admin",
    eyebrow: "Reporting and admin controls",
    title: "Clear settings, and a record of every change",
    body: "Everyday settings sit on one page: school info, pass rules, bathrooms and capacity. Detailed policies, student exceptions, permissions, reports and the change history live under Advanced.",
    points: ["Period and grade rules, daily limits and blackout minutes", "Student exceptions for extra time or a different approval rule", "“Which rule applies?” explains any time limit", "Reports with CSV export"],
    shot: { file: "settings.jpg", alt: "School settings with everyday sections on the left and the bathrooms section open." },
  },
];

export default function PlatformPage() {
  return (
    <>
      <SiteHeader current="/platform" />
      <main id="main">
        <section className="border-b border-line bg-canvas">
          <Container className="py-14 sm:py-20">
            <SectionHeading
              eyebrow="Platform"
              page
              title="One system for passes, bathrooms and hallway safety"
              intro="Each part works on its own and gets better together. Screenshots below are from the interactive demo and use simulated data."
            />
            <nav aria-label="On this page" className="mt-8 flex flex-wrap gap-2">
              {SECTIONS.map((s) => (
                <a key={s.id} href={`#${s.id}`} className="rounded-full bg-white px-3.5 py-2 text-sm font-semibold text-ink-2 ring-1 ring-line hover:text-ink">
                  {s.eyebrow}
                </a>
              ))}
            </nav>
          </Container>
        </section>
        {SECTIONS.map((s, i) => (
          <section key={s.id} id={s.id} className={i % 2 ? "border-y border-line bg-canvas py-16 sm:py-20" : "py-16 sm:py-20"} aria-labelledby={`${s.id}-h`}>
            <Container className="grid items-center gap-10 lg:grid-cols-2">
              <div className={i % 2 ? "lg:order-2" : undefined}>
                <SectionHeading id={`${s.id}-h`} eyebrow={s.eyebrow} title={s.title} intro={s.body} />
                <div className="mt-6">
                  <CheckList items={s.points} />
                </div>
              </div>
              <Screenshot file={s.shot.file} alt={s.shot.alt} />
            </Container>
          </section>
        ))}
        <FinalCta />
      </main>
    </>
  );
}
