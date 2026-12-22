import type { Metadata } from "next";
import { SiteHeader } from "@/site/header";
import { siteHref } from "@/site/links";
import { ButtonLink, CheckList, Container, FinalCta, Screenshot, SectionHeading } from "@/site/ui";

export const metadata: Metadata = {
  title: "How it works · RealPass",
  description: "The RealPass workflow in five steps: request, check, decide, track and return.",
};

const STEPS: { title: string; body: string; detail: string[]; shot: { file: string; alt: string } }[] = [
  {
    title: "The student requests a pass",
    body: "On a phone, Chromebook or the classroom device, the student picks a destination and a reason. Busy bathrooms are marked before they choose.",
    detail: ["Bathrooms show how busy they are", "Urgent requests are always available", "Students see their limits and time up front"],
    shot: { file: "student-bathrooms.jpg", alt: "Student request screen with boys', girls' and all-gender bathrooms and how busy each one is." },
  },
  {
    title: "RealPass checks the rules and the room",
    body: "School, period and grade rules are checked first, then student exceptions. For bathrooms, the doorway count is compared with the bathroom's limit, as long as the count is reliable.",
    detail: ["Closed bathrooms and blackout minutes are respected", "Unreliable counts are never read as empty", "“Which rule applies?” shows administrators exactly why"],
    shot: { file: "which-rule.jpg", alt: "Which rule applies? panel listing the student exception, grade rule, period rule and school default for one student and bathroom." },
  },
  {
    title: "Approved automatically, or sent to the teacher",
    body: "If there's room and the rules allow it, the pass starts right away. Otherwise the teacher gets the request with a one-line reason, like “Bathroom full: your decision”.",
    detail: ["Teachers approve or deny in one tap", "Full bathrooms can be set to make the student wait instead", "Over-limit approvals need a reason and are recorded"],
    shot: { file: "teacher.jpg", alt: "Teacher home with a request waiting and students out of class." },
  },
  {
    title: "The pass is timed and visible",
    body: "The student sees a timer and pass code. The teacher sees who is out. A reminder comes before time runs out, then follow-up alerts if the pass goes overdue.",
    detail: ["Staff can check a pass code in the hallway", "Busy bathrooms and unexplained traffic raise reviewable alerts", "Alerts never come from identifying anyone"],
    shot: { file: "alerts.jpg", alt: "Alerts page with an overdue pass and bathroom alerts, each with a suggested next step." },
  },
  {
    title: "The student returns and the record is complete",
    body: "The student taps “I'm back” and the teacher confirms. Passes, decisions and staff actions feed reports and the change history.",
    detail: ["Return confirmation keeps records accurate", "Reports show busy periods and bathroom use", "Every staff action is saved with who, when and why"],
    shot: { file: "pass.jpg", alt: "A student's active pass with a timer, pass code and I'm back button." },
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <SiteHeader current="/how-it-works" />
      <main id="main">
        <section className="border-b border-line bg-canvas">
          <Container className="py-14 sm:py-20">
            <SectionHeading eyebrow="How it works" page
              title="From request to return in five steps" intro="The same simple flow for every destination. Bathrooms add one extra check: is there room?" />
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href={siteHref("/demo")}>Try it in the interactive demo</ButtonLink>
            </div>
          </Container>
        </section>
        <section className="py-16 sm:py-20" aria-label="Workflow steps">
          <Container>
            <ol className="space-y-16">
              {STEPS.map((s, i) => (
                <li key={s.title} className="grid items-center gap-8 lg:grid-cols-[1fr_1fr]">
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="grid size-11 place-items-center rounded-full bg-navy-900 font-display text-lg font-bold text-white">{i + 1}</span>
                      <span className="text-sm font-semibold uppercase tracking-wider text-ink-3">Step {i + 1} of 5</span>
                    </div>
                    <h2 className="mt-4 font-display text-2xl font-bold text-navy-950 sm:text-3xl">{s.title}</h2>
                    <p className="mt-3 text-lg leading-relaxed text-ink-2">{s.body}</p>
                    <div className="mt-5">
                      <CheckList items={s.detail} />
                    </div>
                  </div>
                  <Screenshot file={s.shot.file} alt={s.shot.alt} />
                </li>
              ))}
            </ol>
          </Container>
        </section>
        <section className="border-t border-line bg-canvas py-16" aria-labelledby="setup-h">
          <Container className="grid gap-10 lg:grid-cols-2">
            <SectionHeading id="setup-h" eyebrow="Getting set up" title="What a rollout involves" />
            <CheckList
              items={[
                "Your bell schedules, destinations and pass rules are entered with you during onboarding.",
                "Students and staff sign in on devices the school already has.",
                "Doorway sensors are optional. Without them, bathroom requests use pass limits or go to the teacher.",
                "If you add sensors, they are mounted at the door on the hallway side, never inside. They have no camera and take no pictures of any kind. Hardware and installation are quoted separately.",
              ]}
            />
          </Container>
        </section>
        <FinalCta />
      </main>
    </>
  );
}
