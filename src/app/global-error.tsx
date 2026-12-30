"use client";

import { PageCrash } from "@/components/page-crash";
import "./globals.css";

/** The last resort, for when even the layout around every page fails. It brings its own <html>. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>HallTempo</title>
        <PageCrash error={error} onRetry={retry} />
      </body>
    </html>
  );
}
