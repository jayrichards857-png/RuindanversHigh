import { ChartColumn, CircleCheck, ClipboardList, DoorOpen, EyeOff, Gauge, ScanEye, ShieldCheck, Timer, Users } from "lucide-react";
import type { Metadata } from "next";
import { VideoFigure } from "@/site/demo-video";
import { SiteHeader } from "@/site/header";
import { assetHref, siteHref } from "@/site/links";
import { PLANS } from "@/site/pricing";
import { ButtonLink, CheckList, Container, Faq, FinalCta, Screenshot, SectionHeading } from "@/site/ui";
import { DEMO_VIDEOS } from "@/site/videos";

export const metadata: Metadata = {
  title: "HallTempo — Digital hall passes with automatic bathroom approval",
  description:
    "HallTempo replaces paper hall passes with a simple digital workflow. Bathroom requests are approved automatically when there is room, teachers stay in control, and administrators see where it's getting busy without identifying anyone.",
};

const FEATURES = [
  { icon: ClipboardList, title: "Digital passes", body: "Students request a pass in a few taps. Every pass has a destination, a time limit and a pass code staff can check." },
  { icon: CircleCheck, title: "Automatic bathroom approval", body: "If school rules allow it and the bathroom has room, the pass starts right away. If not, it goes to the teacher." },
  { icon: Gauge, title: "Occupancy and busy levels", body: "See how full each bathroom is from anonymous doorway counts, and where traffic is building up." },
  { icon: Users, title: "Staff dashboards", body: "Teachers see their class. Administrators see the whole school: who is out, what is overdue, what needs a look." },
  { icon: Timer, title: "Overdue alerts", body: "Reminders before time runs out, then follow-up alerts for the teacher and, if needed, the office." },
  { icon: ScanEye, title: "Hallway monitoring", body: "Anonymous entrance counts flag unusual traffic, including traffic that active passes don't explain." },
  { icon: ChartColumn, title: "Reports", body: "Busiest periods, pass trends and bathroom use. Export to CSV for your own analysis." },
  { icon: ShieldCheck, title: "Admin controls", body: "Open or close bathrooms, set limits, pass rules and exceptions. Every change is saved in the change history." },
];

export default function HomePage() {
  return (
    <>
      <SiteHeader current="/" />
      <main id="main">
        {/* Hero */}
        <section className="border-b border-line bg-gradient-to-b from-canvas to-white">
          <Container className="grid items-center gap-12 py-14 sm:py-20 lg:grid-cols-[1fr_1.05fr]">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink-2 ring-1 ring-line">
                <span className="size-2 rounded-full bg-good" aria-hidden /> School movement management
              </p>
              <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.08] tracking-tight text-navy-950 sm:text-5xl lg:text-[3.4rem]">
                Hall passes that check the bathroom before they approve.
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-2">
                HallTempo replaces paper passes with one simple workflow. Students request, bathrooms with room are approved automatically, teachers stay in control, and administrators see
                who is out and where it&apos;s getting busy.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <ButtonLink href={siteHref("/request-demo")}>Request a demo</ButtonLink>
                <ButtonLink href="#videos" variant="secondary">
                  Watch the demo
                </ButtonLink>
                <ButtonLink href={siteHref("/demo")} variant="secondary">
                  Explore the interactive demo
                </ButtonLink>
              </div>
              <p className="mt-4 text-sm text-ink-3">The interactive demo runs in your browser on a fictional school. No sign-up, no real student data.</p>
            </div>
            <Screenshot
              priority
              file="teacher.jpg"
              alt="HallTempo teacher home: a request waiting for a decision, students currently out of class with their time remaining, and the bathrooms nearby."
              caption="Teacher home in the interactive demo (simulated data)."
            />
          </Container>
        </section>

        {/* Demo videos */}
        <section id="videos" className="scroll-mt-20 border-b border-line py-16 sm:py-24" aria-labelledby="videos-h">
          <Container>
            <SectionHeading
              id="videos-h"
              eyebrow="Watch the demo"
              title="It counts people. Never who they are."
              intro="A camera looks at the hallway outside a doorway, never inside. HallTempo counts who crosses the line, in and out, and how busy the hallway is. Labels like T02 are temporary and belong to no one."
            />
            <div className="mt-10 grid gap-10 lg:grid-cols-2">
              {DEMO_VIDEOS.map((v) => (
                <VideoFigure key={v.file} video={v} />
              ))}
            </div>
            <p className="mt-8 max-w-3xl text-sm leading-relaxed text-ink-3">
              Recorded footage, not a live camera and not a school. Camera counting is still in development, and the interactive demo uses simulated counts. Footage:{" "}
              <a href="https://homepages.inf.ed.ac.uk/rbf/CAVIARDATA1/" className="underline underline-offset-2 hover:text-ink">
                CAVIAR project
              </a>
              , CC BY-SA. Heads blurred, counts and boxes added. These edited videos are shared under the same{" "}
              <a href={assetHref("videos/NOTICE.txt")} className="underline underline-offset-2 hover:text-ink">
                license
              </a>
              .
            </p>
          </Container>
        </section>

        {/* Roles */}
        <section className="py-16 sm:py-24" aria-labelledby="roles-h">
          <Container>
            <SectionHeading id="roles-h" eyebrow="For everyone in the building" title="Less time on passes. More time teaching." intro="Each role sees only what it needs, in plain language, on any phone, tablet or laptop." />
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {[
                {
                  title: "Administrators",
                  items: ["One list of what needs attention right now", "Open, close and set limits for each bathroom", "Follow-up alerts for overdue passes", "Reports and a full change history"],
                },
                {
                  title: "Teachers",
                  items: ["Bathroom passes approve themselves when there's room", "One tap to approve or deny everything else", "See who is out and for how long", "Confirm returns and message other staff"],
                },
                {
                  title: "Students",
                  items: ["Request a pass in a few taps", "See right away if a bathroom is busy", "A clear timer and pass code on the pass", "Tap “I'm back” when you return"],
                },
              ].map((r) => (
                <div key={r.title} className="rounded-2xl border border-line bg-white p-6">
                  <h3 className="font-display text-xl font-bold text-navy-950">{r.title}</h3>
                  <div className="mt-4">
                    <CheckList items={r.items} />
                  </div>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* Automatic approval */}
        <section className="border-y border-line bg-canvas py-16 sm:py-24" aria-labelledby="auto-h">
          <Container className="grid items-center gap-12 lg:grid-cols-2">
            <div>
              <SectionHeading
                id="auto-h"
                eyebrow="The core of HallTempo"
                title="Automatic approval, only when there's room"
                intro="When a student asks for the bathroom, HallTempo checks the rules and the room inside before anyone has to stop teaching."
              />
              <ol className="mt-8 space-y-4">
                {[
                  ["Check the rules", "Pass limits, class limits, period rules and closures come first."],
                  ["Check the room", "The doorway count is compared with the bathroom's limit."],
                  ["Decide", "Room: the pass starts right away. Full: the student is told the bathroom is busy and the teacher can decide."],
                  ["Never guess", "If the sensor count is unavailable or unreliable, HallTempo never assumes the bathroom is empty. It follows the safe fallback you choose."],
                ].map(([t, b], i) => (
                  <li key={t} className="flex gap-4">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-navy-900 font-display text-sm font-bold text-white">{i + 1}</span>
                    <div>
                      <div className="font-semibold text-ink">{t}</div>
                      <p className="text-[15px] text-ink-2">{b}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <Screenshot
              file="student-request.jpg"
              alt="Student request screen showing a bathroom pick with the message: Approved automatically when you send it, about 1 of 4 inside and within school rules."
              caption="The student sees the decision before sending the request (simulated data)."
            />
          </Container>
        </section>

        {/* Features */}
        <section className="py-16 sm:py-24" aria-labelledby="features-h">
          <Container>
            <SectionHeading id="features-h" eyebrow="Platform" title="Everything a school needs to manage movement" />
            <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f) => (
                <li key={f.title} className="rounded-2xl border border-line p-5">
                  <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
                    <f.icon className="size-5" aria-hidden />
                  </span>
                  <h3 className="mt-4 font-semibold text-ink">{f.title}</h3>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{f.body}</p>
                </li>
              ))}
            </ul>
            <div className="mt-8">
              <ButtonLink href={siteHref("/platform")} variant="secondary">
                See the full platform
              </ButtonLink>
            </div>
          </Container>
        </section>

        {/* Admin preview */}
        <section className="border-y border-line bg-canvas py-16 sm:py-24" aria-labelledby="admin-h">
          <Container className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
            <Screenshot file="bathrooms.jpg" alt="Administrator bathrooms page: each bathroom's availability, active passes, estimated people inside, sensor accuracy and busy level." caption="Bathrooms page in the interactive demo (simulated data)." />
            <div>
              <SectionHeading
                id="admin-h"
                eyebrow="Bathrooms and alerts"
                title="Know where it's getting busy, before it's a problem"
                intro="Every bathroom on one screen: open or closed, passes out, about how many people are inside and how sure the count is. Adjust a limit or close a bathroom in two taps."
              />
              <div className="mt-6">
                <CheckList
                  items={["Busy and congested levels you set", "Sensor accuracy shown next to every count", "Staff can correct a count after a walkthrough", "Alerts explain why they appeared and what to do next"]}
                />
              </div>
            </div>
          </Container>
        </section>

        {/* Privacy */}
        <section id="privacy" className="bg-navy-950 py-16 sm:py-24" aria-labelledby="privacy-h">
          <Container>
            <SectionHeading
              id="privacy-h"
              dark
              eyebrow="Privacy-conscious monitoring"
              title="Counts people at the doorway. Never identifies them."
              intro="HallTempo is designed around anonymous doorway counters in public hallways. A count can say an area needs a staff member. It can never say who was there."
            />
            <div className="mt-10 grid gap-6 md:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
                <h3 className="flex items-center gap-2 font-semibold text-white">
                  <DoorOpen className="size-5 text-brand-300" aria-hidden /> What HallTempo does
                </h3>
                <div className="mt-4">
                  <CheckList
                    dark
                    items={[
                      "Counts anonymous entries and exits at bathroom entrances in public hallways",
                      "Estimates how many people are inside and shows how reliable that estimate is",
                      "Flags traffic that active passes don't explain, for staff to review",
                      "Ties alerts about a specific student only to pass records and staff reports",
                    ]}
                  />
                </div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
                <h3 className="flex items-center gap-2 font-semibold text-white">
                  <EyeOff className="size-5 text-brand-300" aria-hidden /> What it never does
                </h3>
                <ul className="mt-4 space-y-2.5 text-[15px] text-navy-200">
                  {[
                    "No cameras or sensors inside bathrooms",
                    "No facial recognition or any biometric identification",
                    "Never links an anonymous count to a student",
                    "Never accuses anyone or takes disciplinary action automatically",
                  ].map((t) => (
                    <li key={t} className="flex gap-3">
                      <span className="mt-2 h-0.5 w-3 shrink-0 bg-serious" aria-hidden />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Container>
        </section>

        {/* Pricing preview */}
        <section className="py-16 sm:py-24" aria-labelledby="pricing-h">
          <Container>
            <SectionHeading id="pricing-h" eyebrow="Proposed launch pricing" title="Simple pricing by school size" intro="Every plan includes the complete core platform. Larger plans add reporting, integrations and more hands-on setup." />
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {PLANS.map((p) => (
                <div key={p.id} className="rounded-2xl border border-line p-6">
                  <h3 className="font-display text-lg font-bold text-navy-950">{p.name}</h3>
                  <p className="mt-1 text-sm text-ink-3">{p.students}</p>
                  <p className="mt-4">
                    <span className="font-display text-4xl font-extrabold text-navy-950">${p.price.toLocaleString("en-US")}</span>
                    <span className="text-ink-3"> / month</span>
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm text-ink-3">More than 2,500 students or several schools? Contact us. Hardware, installation and third-party costs are separate.</p>
            <div className="mt-6">
              <ButtonLink href={siteHref("/pricing")} variant="secondary">
                Compare plans
              </ButtonLink>
            </div>
          </Container>
        </section>

        {/* FAQ */}
        <section className="border-t border-line bg-canvas py-16 sm:py-24" aria-labelledby="faq-h">
          <Container className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
            <SectionHeading id="faq-h" eyebrow="Questions" title="Common questions" />
            <Faq
              items={[
                {
                  q: "Is HallTempo available today?",
                  a: "HallTempo is in development. The interactive demo shows the complete workflow on a fictional school with simulated data. Request a demo to talk about a pilot at your school.",
                },
                {
                  q: "Do we need cameras or sensors?",
                  a: "No. Without doorway sensors, HallTempo still runs digital passes, approvals, limits and alerts, and decides bathroom requests from pass limits or sends them to the teacher, whichever you choose. Doorway counters add live occupancy.",
                },
                {
                  q: "What happens if a sensor stops working?",
                  a: "HallTempo never treats a missing or unreliable count as an empty bathroom. It shows the accuracy next to every count, and requests follow the fallback you set: a teacher decides, or only pass limits are checked.",
                },
                {
                  q: "Can HallTempo tell who is in a bathroom?",
                  a: "No. Doorway counts are anonymous. Information about a specific student only ever comes from their pass, their teacher or a staff report, never from a sensor or camera.",
                },
                {
                  q: "Can teachers still decide?",
                  a: "Yes. Automatic approval can be turned off for the whole school or for any bathroom, and teachers can approve, deny, end or extend passes at any time.",
                },
                {
                  q: "Which hardware is supported?",
                  a: "No specific hardware is certified yet. HallTempo is designed for anonymous doorway counters mounted in public hallways outside bathroom entrances. Supported devices will be listed before launch, and hardware is priced separately.",
                },
              ]}
            />
          </Container>
        </section>

        <FinalCta />
      </main>
    </>
  );
}

