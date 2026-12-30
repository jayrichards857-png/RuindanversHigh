import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { SiteHeader } from "@/site/header";
import { siteHref } from "@/site/links";
import { COMPARE, CORE, ONBOARDING, PLANS, SUPPORT } from "@/site/pricing";
import { ButtonLink, CheckList, Container, Faq, FinalCta, SectionHeading } from "@/site/ui";

export const metadata: Metadata = {
  title: "Pricing · HallTempo",
  description: "Proposed launch pricing for HallTempo: Starter $250/month up to 500 students, School $500/month up to 1,000, Campus $1,000/month up to 2,500. Every plan includes the complete core platform.",
};

export default function PricingPage() {
  return (
    <>
      <SiteHeader current="/pricing" />
      <main id="main">
        <section className="border-b border-line bg-canvas">
          <Container className="py-14 sm:py-20">
            <p className="inline-flex rounded-full bg-warn-bg px-3 py-1 text-xs font-bold uppercase tracking-wider text-warn-ink ring-1 ring-warn/40">Proposed launch pricing</p>
            <h1 className="mt-4 max-w-3xl font-display text-4xl font-extrabold tracking-tight text-navy-950 sm:text-5xl">Priced by school size. Every plan gets the whole platform.</h1>
            <p className="mt-4 max-w-2xl text-lg text-ink-2">
              One monthly price per school, based on enrollment. Larger plans add reporting, integrations and more hands-on setup. Prices may change before launch.
            </p>
          </Container>
        </section>

        <section className="py-14" aria-labelledby="plans-h">
          <h2 id="plans-h" className="sr-only">
            Plans
          </h2>
          <Container>
            <ul className="grid gap-5 lg:grid-cols-3">
              {PLANS.map((p) => {
                const featured = p.id === "school";
                return (
                  <li key={p.id} className={`relative flex flex-col rounded-2xl border bg-white p-6 sm:p-7 ${featured ? "border-brand-600 ring-1 ring-brand-600" : "border-line-strong"}`}>
                    {featured && <span className="absolute -top-3 left-6 rounded-full bg-brand-600 px-2.5 py-1 text-xs font-bold text-white">Most schools</span>}
                    <h3 className="font-display text-2xl font-bold text-navy-950">{p.name}</h3>
                    <p className="mt-1 font-semibold text-ink-2">{p.students}</p>
                    <p className="mt-5">
                      <span className="font-display text-5xl font-extrabold tracking-tight text-navy-950">${p.price.toLocaleString("en-US")}</span>
                      <span className="text-ink-3"> per month</span>
                    </p>
                    <p className="mt-3 text-[15px] text-ink-2">{p.forWho}</p>
                    <div className="mt-6 border-t border-line pt-6">
                      {p.inherits && <p className="mb-3 text-sm font-semibold text-ink">{p.inherits}</p>}
                      <CheckList items={p.features} />
                    </div>
                    <div className="mt-auto pt-8">
                      <ButtonLink href={siteHref("/request-demo")} variant={featured ? "primary" : "secondary"} className="w-full">
                        Request a demo
                      </ButtonLink>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-5 flex flex-col gap-4 rounded-2xl border border-line-strong bg-canvas p-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-display text-xl font-bold text-navy-950">More than 2,500 students, or a whole district?</h3>
                <p className="mt-1 text-[15px] text-ink-2">Larger deployments are priced with you, based on schools, students and the setup you need.</p>
              </div>
              <ButtonLink href={siteHref("/request-demo")} variant="secondary">
                Contact sales
              </ButtonLink>
            </div>
          </Container>
        </section>

        <section className="border-y border-line bg-canvas py-14" aria-labelledby="core-h">
          <Container className="grid gap-10 lg:grid-cols-[1fr_1.4fr]">
            <SectionHeading id="core-h" eyebrow="Every plan" title="Included in every plan" intro="No plan is a cut-down version. Starter schools get the same core HallTempo as Campus schools." />
            <CheckList items={CORE} />
          </Container>
        </section>

        <section className="py-14" aria-labelledby="compare-h">
          <Container>
            <SectionHeading id="compare-h" title="Compare plans" />
            <div className="mt-8 overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[620px] text-left text-[15px]">
                <caption className="sr-only">Features included in each HallTempo plan</caption>
                <thead className="bg-canvas">
                  <tr>
                    <th scope="col" className="px-5 py-4 font-semibold text-ink-2">
                      Feature
                    </th>
                    {PLANS.map((p) => (
                      <th key={p.id} scope="col" className="px-5 py-4 text-center">
                        <div className="font-display text-base font-bold text-navy-950">{p.name}</div>
                        <div className="text-sm font-normal text-ink-3">${p.price.toLocaleString("en-US")}/mo</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-line">
                    <th scope="row" className="px-5 py-3.5 font-medium text-ink">
                      Students
                    </th>
                    {PLANS.map((p) => (
                      <td key={p.id} className="px-5 py-3.5 text-center text-ink-2">
                        {p.students.replace("Up to ", "up to ")}
                      </td>
                    ))}
                  </tr>
                  {COMPARE.map((row) => (
                    <tr key={row.label} className="border-t border-line">
                      <th scope="row" className="px-5 py-3.5 font-medium text-ink">
                        {row.label}
                      </th>
                      {PLANS.map((p) => (
                        <td key={p.id} className="px-5 py-3.5 text-center">
                          {row.label === "Onboarding" ? (
                            <span className="text-ink-2">{ONBOARDING[p.id]}</span>
                          ) : row.label === "Support" ? (
                            <span className="text-ink-2">{SUPPORT[p.id]}</span>
                          ) : row.plans.includes(p.id) ? (
                            <Check className="mx-auto size-5 text-good-ink" aria-label="Included" />
                          ) : (
                            <Minus className="mx-auto size-5 text-line-strong" aria-label="Not included" />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Container>
        </section>

        <section className="border-t border-line bg-canvas py-14" aria-labelledby="extra-h">
          <Container className="grid gap-10 lg:grid-cols-2">
            <SectionHeading
              id="extra-h"
              eyebrow="Priced separately"
              title="Hardware, installation and third-party costs"
              intro="Plan prices cover the HallTempo software and the support listed for each plan. These are quoted separately, only if you need them:"
            />
            <CheckList
              items={[
                "Doorway counters or other sensors for bathroom entrances",
                "Installation, mounting and network work at your school",
                "Third-party services, such as student information system connectors or single sign-on providers, where they charge their own fees",
              ]}
            />
          </Container>
        </section>

        <section id="faq" className="py-14" aria-labelledby="pfaq-h">
          <Container className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
            <SectionHeading id="pfaq-h" eyebrow="Pricing questions" title="Good to know" />
            <Faq
              items={[
                { q: "What counts as a student?", a: "Students enrolled at the school using HallTempo. Pick the plan whose limit covers your enrollment. If you're close to a limit, talk to us." },
                {
                  q: "Does Starter include occupancy monitoring?",
                  a: "Starter shows bathroom availability and busy levels from active passes, and automatic approval checks pass limits. Live occupancy from doorway sensors needs a supported sensor integration, included from the School plan.",
                },
                { q: "Do we have to buy sensors?", a: "No. Every plan works without sensors. Sensors only add live occupancy counts, and they're priced separately." },
                { q: "Is this the final price?", a: "These are proposed launch prices. They may change before HallTempo launches. Any quote you receive will state the final price." },
                { q: "What about several schools?", a: "Each school is priced on its own enrollment. For a district or a deployment above 2,500 students, contact us for pricing." },
              ]}
            />
          </Container>
        </section>
        <FinalCta title="Not sure which plan fits?" body="Tell us your enrollment and how your school handles passes today. We'll recommend a plan and walk you through the demo." />
      </main>
    </>
  );
}
