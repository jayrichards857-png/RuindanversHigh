import type { Metadata } from "next";
import { Phone } from "lucide-react";
import { DEMO_PHONE } from "@/site/contact";
import { DemoRequestForm } from "@/site/demo-request-form";
import { SiteHeader } from "@/site/header";
import { siteHref } from "@/site/links";
import { ButtonLink, CheckList, Container } from "@/site/ui";

export const metadata: Metadata = {
  title: "Request a demo · HallTempo",
  description: "Ask for a HallTempo walkthrough using your school's bell schedule, bathrooms and pass rules.",
};

export default function RequestDemoPage() {
  return (
    <>
      <SiteHeader current="/request-demo" />
      <main id="main" className="bg-canvas">
        <Container className="grid gap-12 py-14 sm:py-20 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <h1 className="font-display text-4xl font-extrabold tracking-tight text-navy-950 sm:text-5xl">Request a demo</h1>
            <p className="mt-4 text-lg leading-relaxed text-ink-2">Tell us a little about your school. A walkthrough covers:</p>
            <div className="mt-6">
              <CheckList
                items={[
                  "How automatic bathroom approval would work with your bathrooms and rules",
                  "What teachers, students and the office see day to day",
                  "Whether doorway sensors make sense for your building",
                  "Which plan fits your enrollment",
                ]}
              />
            </div>
            <div className="mt-8 rounded-2xl border border-line bg-white p-5">
              <h2 className="font-semibold text-ink">Prefer to talk?</h2>
              <p className="mt-1 text-[15px] text-ink-2">Call us to set up a demo.</p>
              <a href={DEMO_PHONE.href} className="mt-3 inline-flex min-h-11 items-center gap-2 text-lg font-bold text-brand-700 hover:text-brand-800">
                <Phone className="size-5" aria-hidden /> {DEMO_PHONE.display}
              </a>
            </div>
            <div className="mt-4 rounded-2xl border border-line bg-white p-5">
              <h2 className="font-semibold text-ink">Can&apos;t wait?</h2>
              <p className="mt-1 text-[15px] text-ink-2">The interactive demo lets you try every role right now, with a fictional school and simulated data.</p>
              <ButtonLink href={siteHref("/demo")} variant="secondary" className="mt-4">
                Explore the interactive demo
              </ButtonLink>
            </div>
          </div>
          <DemoRequestForm />
        </Container>
      </main>
    </>
  );
}
