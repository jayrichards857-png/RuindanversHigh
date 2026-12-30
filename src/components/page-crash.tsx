"use client";

import { useEffect } from "react";

const STATIC = process.env.REALPASS_LINKS === "static";

/** Shown instead of a white page when something in HallTempo breaks. */
export function PageCrash({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  useEffect(() => {
    console.error(error);
    if (STATIC) return;
    const e = error instanceof Error ? error : new Error("not an error object");
    // Plain fetch: whatever broke may be in the app's own code.
    void fetch("/api/page-error", {
      method: "POST",
      headers: { "content-type": "application/json", "x-realpass": "1" },
      body: JSON.stringify({ message: `${e.name}: ${e.message}`, digest: (e as { digest?: string }).digest, page: window.location.pathname + window.location.hash.replace(/=.*/, "") }),
    }).catch(() => {});
  }, [error]);
  return (
    <main className="grid min-h-screen place-items-center bg-canvas px-4">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-white p-6 text-center shadow-sm">
        <h1 className="font-display text-xl font-bold text-ink">This page stopped working</h1>
        <p className="mt-2 text-sm text-ink-2">Passes and settings that were already saved are safe. If you were in the middle of something, check whether it went through.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onRetry} className="h-11 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
            Try again
          </button>
          <button type="button" onClick={() => window.location.reload()} className="h-11 rounded-lg border border-line-strong bg-white px-4 text-sm font-semibold text-ink hover:bg-canvas">
            Reload the page
          </button>
        </div>
        <p className="mt-4 text-xs text-ink-3">{STATIC ? "" : "The people who run this server have been told. "}If a student needs to go now, let them, and add the pass later.</p>
      </div>
    </main>
  );
}
