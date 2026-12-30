import { ArrowRight, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { assetHref, siteHref } from "./links";

const cx = (...p: (string | false | undefined)[]) => p.filter(Boolean).join(" ");

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("mx-auto max-w-6xl px-4 sm:px-6", className)}>{children}</div>;
}

export function Eyebrow({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return <p className={cx("text-xs font-bold uppercase tracking-[0.14em]", dark ? "text-brand-300" : "text-brand-700")}>{children}</p>;
}

export function SectionHeading({ eyebrow, title, intro, id, dark, center, page }: { eyebrow?: string; title: string; intro?: ReactNode; id?: string; dark?: boolean; center?: boolean; page?: boolean }) {
  const H = page ? "h1" : "h2";
  return (
    <div className={cx("max-w-3xl", center && "mx-auto text-center")}>
      {eyebrow && <Eyebrow dark={dark}>{eyebrow}</Eyebrow>}
      <H id={id} className={cx("mt-2 font-display font-bold tracking-tight", page ? "text-4xl font-extrabold sm:text-5xl" : "text-3xl sm:text-4xl", dark ? "text-white" : "text-navy-950")}>
        {title}
      </H>
      {intro && <p className={cx("mt-4 text-lg leading-relaxed", dark ? "text-navy-200" : "text-ink-2")}>{intro}</p>}
    </div>
  );
}

export function ButtonLink({ href, children, variant = "primary", className }: { href: string; children: ReactNode; variant?: "primary" | "secondary" | "light"; className?: string }) {
  return (
    <a
      href={href}
      className={cx(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors",
        variant === "primary" && "bg-brand-600 text-white hover:bg-brand-700",
        variant === "secondary" && "bg-white text-navy-900 ring-1 ring-line-strong hover:bg-canvas",
        variant === "light" && "bg-white/10 text-white ring-1 ring-white/25 hover:bg-white/15",
        className,
      )}
    >
      {children}
      {variant !== "primary" && <ArrowRight className="size-4" aria-hidden />}
    </a>
  );
}

/** A real screenshot of the interactive demo, framed like a browser window. */
export function Screenshot({ file, alt, caption, className, priority }: { file: string; alt: string; caption?: string; className?: string; priority?: boolean }) {
  return (
    <figure className={className}>
      <div className="overflow-hidden rounded-2xl border border-line-strong bg-white shadow-[0_24px_60px_-28px_rgba(10,26,58,0.45)]">
        <div className="flex h-7 items-center gap-1.5 border-b border-line bg-canvas px-3" aria-hidden>
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, plain files */}
        <img src={assetHref(`screens/${file}`)} alt={alt} className="block h-auto w-full" loading={priority ? "eager" : "lazy"} decoding="async" />
      </div>
      {caption && <figcaption className="mt-2 text-xs text-ink-3">{caption}</figcaption>}
    </figure>
  );
}

export function Faq({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="divide-y divide-line rounded-2xl border border-line bg-white">
      {items.map((f) => (
        <details key={f.q} className="group px-5">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-base font-semibold text-ink [&::-webkit-details-marker]:hidden">
            {f.q}
            <ChevronDown className="size-5 shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="pb-5 text-[15px] leading-relaxed text-ink-2">{f.a}</div>
        </details>
      ))}
    </div>
  );
}

export function CheckList({ items, dark }: { items: ReactNode[]; dark?: boolean }) {
  return (
    <ul className="space-y-2.5">
      {items.map((t, i) => (
        <li key={i} className={cx("flex gap-3 text-[15px] leading-relaxed", dark ? "text-navy-200" : "text-ink-2")}>
          <svg viewBox="0 0 20 20" className={cx("mt-0.5 size-5 shrink-0", dark ? "text-brand-300" : "text-good-ink")} aria-hidden>
            <path d="m5 10.5 3.2 3.2L15 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

export function FinalCta({
  title = "See HallTempo with your own schedule and bathrooms",
  body = "Tell us about your school and we'll set up a walkthrough using your bell schedule, bathrooms and pass rules. Or try the interactive demo right now, no sign-up needed.",
}: {
  title?: string;
  body?: string;
}) {
  return (
    <section className="bg-navy-900" aria-labelledby="final-cta">
      <Container className="flex flex-col items-start gap-6 py-16 md:flex-row md:items-center md:justify-between">
        <div className="max-w-2xl">
          <h2 id="final-cta" className="font-display text-3xl font-bold tracking-tight text-white">
            {title}
          </h2>
          <p className="mt-3 text-lg text-navy-200">{body}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={siteHref("/request-demo")}>Request a demo</ButtonLink>
          <ButtonLink href={siteHref("/demo")} variant="light">
            Explore the interactive demo
          </ButtonLink>
        </div>
      </Container>
    </section>
  );
}
