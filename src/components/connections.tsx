"use client";

import { CircleAlert, CircleCheck, Link2, Unlink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { attempt, FormError, PasswordPrompt } from "@/components/account";
import { CleverCard } from "@/components/clever-card";
import { CleverExample } from "@/components/clever-example";
import { GoogleCard } from "@/components/google-card";
import { useToast } from "@/components/overlay";
import type { Status } from "@/components/provider-card";
import { Button, Card } from "@/components/ui";
import { CONNECT_PROBLEM, PROVIDER_NAME, problemText, type Provider } from "@/lib/providers";
import { api, useSession } from "@/state/demo";

type All = { [P in Provider]: Status<P> };

/** What the trip to Google or Clever ended with. It is in the address once, and then taken out. */
function takeResult(): { ok: boolean; text: string } | null {
  const url = new URL(window.location.href);
  const [result, provider] = [url.searchParams.get("connection"), url.searchParams.get("with")];
  if (!result || (provider !== "google" && provider !== "clever")) return null;
  for (const k of ["connection", "with"]) url.searchParams.delete(k);
  window.history.replaceState(null, "", url);
  return result === "ok" ? { ok: true, text: `${PROVIDER_NAME[provider]} is connected.` } : { ok: false, text: problemText(CONNECT_PROBLEM, result, provider) };
}
/** Settings opens on this section when someone comes back from there. */
export const backFromProvider = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("connection");

/** Demo schools can't be connected to anything. They show an example instead. */
export const Connections = () => (useSession().demo ? <CleverExample /> : <RealConnections />);

function RealConnections() {
  const [status, setStatus] = useState<All | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnType<typeof takeResult>>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<All>("/api/connections");
      if (r.ok) setStatus(r.data);
      setError(r.ok ? null : (r.data.error ?? "Couldn't load this page."));
    } catch {
      setError("Couldn't reach the HallTempo server. Check your connection and try again.");
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(() => {
      setResult((r) => r ?? takeResult());
      return load();
    });
  }, [load]);

  return (
    <div className="space-y-6">
      {result && (
        <p role="status" className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm text-ink ${result.ok ? "border-good/40 bg-good-bg" : "border-warn/50 bg-warn-bg"}`}>
          {result.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-good-ink" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn-ink" aria-hidden />}
          {result.text}
        </p>
      )}
      {status ? (
        <>
          <GoogleCard status={status.google} onChange={load} />
          <CleverCard status={status.clever} onChange={load} />
        </>
      ) : (
        <Card title="Google and Clever" icon={Link2}>
          {error ? (
            <div className="flex flex-wrap items-center gap-3">
              <FormError>{error}</FormError>
              <Button size="sm" variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : (
            <p className="text-sm text-ink-3">Loading…</p>
          )}
        </Card>
      )}
    </div>
  );
}

/** Who somebody can sign in with, on their own account page. */
export function LinkedAccounts({ ways, hasPassword, onDone }: { ways: Provider[]; hasPassword: boolean; onDone: () => void }) {
  const toast = useToast();
  const [ask, setAsk] = useState<Provider | null>(null);
  if (!ways.length) return null;
  return (
    <Card title="Linked accounts" subtitle="Other ways to sign in to your HallTempo account." icon={Link2}>
      <ul className="divide-y divide-line text-sm">
        {ways.map((p) => (
          <li key={p} className="flex flex-wrap items-center gap-3 py-2">
            <span className="flex-1 text-ink">
              {PROVIDER_NAME[p]}
              {!hasPassword && <span className="block text-[13px] text-ink-3">Your only way to sign in, so it can&apos;t be unlinked.</span>}
            </span>
            {hasPassword && (
              <Button size="sm" variant="secondary" icon={Unlink} onClick={() => setAsk(p)}>
                Unlink
              </Button>
            )}
          </li>
        ))}
      </ul>
      {ask && (
        <PasswordPrompt
          title={`Unlink ${PROVIDER_NAME[ask]}?`}
          description="You'll sign in with your email and password again."
          action="Unlink"
          onClose={() => setAsk(null)}
          run={async (password) => {
            const r = await attempt("/api/account/unlink", { provider: ask, password });
            if (r.error !== undefined) return r.error;
            toast(`${PROVIDER_NAME[ask]} is unlinked.`, "good");
            setAsk(null);
            onDone();
            return null;
          }}
        />
      )}
    </Card>
  );
}
