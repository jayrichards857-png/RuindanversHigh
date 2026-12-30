"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/brand";
import { NAV, siteHref, type SitePath } from "./links";

export function SiteHeader({ current }: { current?: SitePath }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <a href={siteHref("/")} className="flex items-center gap-2.5 rounded-lg" aria-label="HallTempo home">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold tracking-tight text-navy-900">HallTempo</span>
        </a>
        <nav aria-label="Website" className="hidden flex-1 items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a
              key={n.path}
              href={siteHref(n.path)}
              aria-current={current === n.path ? "page" : undefined}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-ink-2 hover:bg-canvas hover:text-ink aria-[current=page]:text-brand-700"
            >
              {n.label}
            </a>
          ))}
        </nav>
        <a href={siteHref("/request-demo")} className="ml-auto hidden h-10 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 md:ml-0 md:inline-flex">
          Request a demo
        </a>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="site-menu"
          className="ml-auto grid size-11 place-items-center rounded-xl text-ink ring-1 ring-line md:hidden"
        >
          {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        </button>
      </div>
      {open && (
        <nav id="site-menu" aria-label="Website" className="border-t border-line bg-white px-4 pb-4 pt-2 md:hidden">
          <ul>
            {NAV.map((n) => (
              <li key={n.path}>
                <a href={siteHref(n.path)} aria-current={current === n.path ? "page" : undefined} className="flex h-12 items-center rounded-xl px-3 text-base font-semibold text-ink hover:bg-canvas aria-[current=page]:text-brand-700">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
          <a href={siteHref("/request-demo")} className="mt-2 flex h-12 items-center justify-center rounded-xl bg-brand-600 text-base font-semibold text-white">
            Request a demo
          </a>
        </nav>
      )}
    </header>
  );
}
