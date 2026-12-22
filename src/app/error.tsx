"use client";

import { PageCrash } from "@/components/page-crash";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageCrash error={error} onRetry={retry} />;
}
