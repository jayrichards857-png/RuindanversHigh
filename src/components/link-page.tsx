"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { siteHref } from "@/site/links";
import { BrandMark } from "./brand";

const STATIC = process.env.REALPASS_LINKS === "static";
const noopSubscribe = () => () => {};

/** Reads the one-time token from the link's #fragment, which browsers never send to a server or put in logs. */
const readToken = () => new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") ?? "";
export const useLinkToken = () => useSyncExternalStore(noopSubscribe, readToken, () => null);

/** The small page an invitation or reset link opens. `token` is null until the browser has read it. */
export function LinkPage({ token, feature, children }: { token: string | null; feature: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold text-navy-900">HallTempo</span>
        </div>
        {token === null ? <p className="text-sm text-ink-3">Loading…</p> : STATIC ? <LinkProblem title="Not available here" text={`${feature} need a HallTempo server. This is the offline preview, which only includes the demo schools.`} /> : children}
      </div>
    </div>
  );
}

export function LinkProblem({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h1 className="font-display text-xl font-bold text-ink">{title}</h1>
      <p className="mt-2 text-sm text-ink-2">{text}</p>
      <a href={siteHref("/")} className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
        Go to the HallTempo website
      </a>
    </>
  );
}
