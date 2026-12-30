import { BrandMark } from "@/components/brand";
import { DEMO_PHONE } from "./contact";
import { siteHref } from "./links";

export function SiteFooter() {
  const col = "space-y-2 text-sm";
  const link = "text-navy-200 hover:text-white";
  return (
    <footer className="bg-navy-950 text-navy-200">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <BrandMark className="size-8" />
            <span className="font-display text-lg font-bold text-white">HallTempo</span>
          </div>
          <p className="mt-3 max-w-sm text-sm">Digital hall passes, automatic bathroom approvals and privacy-conscious occupancy monitoring for schools.</p>
          <p className="mt-4 max-w-sm text-xs text-navy-300">
            HallTempo is in development. The interactive demo runs entirely in your browser on simulated data: no real students, cameras or sensors are connected. Prices shown are proposed launch pricing.
          </p>
        </div>
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Product</h2>
          <ul className={`mt-3 ${col}`}>
            <li><a className={link} href={siteHref("/platform")}>Platform</a></li>
            <li><a className={link} href={siteHref("/how-it-works")}>How it works</a></li>
            <li><a className={link} href={siteHref("/pricing")}>Pricing</a></li>
            <li><a className={link} href={siteHref("/demo")}>Interactive demo</a></li>
          </ul>
        </div>
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Get started</h2>
          <ul className={`mt-3 ${col}`}>
            <li><a className={link} href={siteHref("/request-demo")}>Request a demo</a></li>
            <li><a className={link} href={DEMO_PHONE.href}>Call {DEMO_PHONE.display}</a></li>
            <li><a className={link} href={siteHref("/pricing", "faq")}>Pricing questions</a></li>
            <li><a className={link} href={siteHref("/", "privacy")}>Privacy approach</a></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10 px-4 py-4 text-center text-xs text-navy-300">HallTempo · school movement management</div>
    </footer>
  );
}
