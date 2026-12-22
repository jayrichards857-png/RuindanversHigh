"use client";

import { CircleAlert, CircleCheck, FolderTree, Link2, RefreshCw, Unlink, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { attempt, FormError, PasswordPrompt } from "@/components/account";
import { Field, Modal, Select, useToast } from "@/components/overlay";
import { PlanList, people } from "@/components/roster";
import { Badge, Button, Card, Toggle } from "@/components/ui";
import { CONNECT_PROBLEM, PROVIDER_NAME, problemText, type FolderChoice, type Provider } from "@/lib/providers";
import type { GooglePreview, listConnections } from "@/server/connections";
import { api, useSession } from "@/state/demo";

type Status = Awaited<ReturnType<typeof listConnections>>["google"];
type Connected = NonNullable<Status["connected"]>;
interface Run {
  at: number;
  ok: boolean | null;
  by: string;
  added?: number;
  changed?: number;
  left?: number;
  problemCount?: number;
  error?: string;
}

const CHOICE: Record<FolderChoice, string> = { teacher: "Teachers", monitor: "Hall monitors", "9": "Students, grade 9", "10": "Students, grade 10", "11": "Students, grade 11", "12": "Students, grade 12" };
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** What the trip to Google ended with. It is in the address once, and then taken out. */
function takeResult(): { ok: boolean; text: string } | null {
  const url = new URL(window.location.href);
  const [result, provider] = [url.searchParams.get("connection"), url.searchParams.get("with")];
  if (!result || (provider !== "google" && provider !== "clever")) return null;
  for (const k of ["connection", "with"]) url.searchParams.delete(k);
  window.history.replaceState(null, "", url);
  return result === "ok" ? { ok: true, text: `${PROVIDER_NAME[provider]} is connected.` } : { ok: false, text: problemText(CONNECT_PROBLEM, result, provider) };
}
/** Settings opens on this section when someone comes back from Google. */
export const backFromProvider = () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("connection");

export function Connections() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnType<typeof takeResult>>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<{ google: Status }>("/api/connections");
      if (r.ok) setStatus(r.data.google);
      setError(r.ok ? null : (r.data.error ?? "Couldn't load this page."));
    } catch {
      setError("Couldn't reach the RealPass server. Check your connection and try again.");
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
        <GoogleCard status={status} onChange={load} />
      ) : (
        <Card title="Google Workspace" icon={Link2}>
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

function GoogleCard({ status: s, onChange }: { status: Status; onChange: () => Promise<void> }) {
  const { hasPassword } = useSession();
  const toast = useToast();
  const [ask, setAsk] = useState<"sign-in" | "people" | "off" | null>(null);
  const [choosing, setChoosing] = useState(false);
  const c = s.connected;

  const connect = (withPeople: boolean) => async (password: string) => {
    const r = await attempt<{ url: string }>("/api/connections", { action: "connect", provider: "google", people: withPeople, password });
    if (r.error !== undefined) return r.error;
    window.location.assign(r.data.url);
    return null;
  };
  const disconnect = async (password: string) => {
    const r = await attempt<{ revoked: boolean }>("/api/connections", { action: "disconnect", provider: "google", password });
    if (r.error !== undefined) return r.error;
    toast(r.data.revoked ? "Google is disconnected." : "Google is disconnected here, but Google didn't confirm. Also remove RealPass in your Google account's settings, under third-party connections.", r.data.revoked ? "good" : "warn");
    setAsk(null);
    await onChange();
    return null;
  };
  const setSignIn = async (on: boolean) => {
    const r = await attempt("/api/connections", { action: "sign-in", provider: "google", on });
    if (r.error !== undefined) toast(r.error, "warn");
    await onChange();
  };

  return (
    <Card title="Google Workspace" subtitle="Sign in with school Google accounts, and keep your list of people up to date." icon={Link2} action={<Badge tone={!c ? "muted" : c.problem ? "warn" : "good"}>{!c ? "Not connected" : c.problem ? "Needs a look" : "Connected"}</Badge>}>
      {s.testStandIn && <p className="mb-4 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink">This server uses a test stand-in, not the real Google.</p>}
      {!s.available ? (
        <p className="text-sm text-ink-2">
          <strong className="text-ink">Not set up on this server.</strong> The person who runs RealPass has to register it with Google first. The steps are in <code className="font-mono text-[13px]">docs/google.md</code>. Until then everyone signs in with a password.
        </p>
      ) : !c ? (
        <div className="space-y-4 text-sm text-ink-2">
          <p>You go to Google, choose an account from your school, and come back. RealPass can never change anything at Google.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <Option title="Sign-in only" text="People who are already in RealPass can use their Google account instead of a password. Any Google account from your school can turn this on." button="Connect sign-in" onClick={() => setAsk("sign-in")} />
            <Option title="Sign-in and people" text="Also adds your teachers and students from Google, and removes them when they leave. Needs a Google Workspace administrator." button="Connect with people" primary onClick={() => setAsk("people")} />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {c.problem && (
            <p role="alert" className="flex items-start gap-2.5 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn-ink" aria-hidden />
              {c.problem}
            </p>
          )}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="text-ink-3">Your Google Workspace</dt>
            <dd className="break-words text-ink">{c.domains.join(", ")}</dd>
            <dt className="text-ink-3">Connected</dt>
            <dd className="text-ink">
              {when(c.at)} by {c.by}, with {c.account}
            </dd>
          </dl>
          <div className="border-t border-line">
            <Toggle checked={c.signIn} onChange={(on) => void setSignIn(on)} label="Sign in with Google" description="Shows the button on your school's sign-in page. Two-step sign-in in RealPass still applies." />
          </div>
          <div className="border-t border-line pt-4">
            <h3 className="text-sm font-semibold text-ink">People from Google</h3>
            {c.people ? (
              <>
                <p className="mt-1 text-[13px] text-ink-3">{c.nightly ? "Updated every night. You can also do it now." : "Only updated when you do it here."} Administrators are never added or removed this way.</p>
                <Button className="mt-3" icon={UserPlus} onClick={() => setChoosing(true)}>
                  {Object.keys(c.folders).length ? "Check for changes" : "Choose who to bring in"}
                </Button>
                <Runs runs={s.runs as unknown as Run[]} />
              </>
            ) : (
              <>
                <p className="mt-1 text-[13px] text-ink-3">RealPass can&apos;t see your list of people. A Google Workspace administrator can allow it.</p>
                <Button className="mt-3" variant="secondary" icon={UserPlus} onClick={() => setAsk("people")}>
                  Allow the list of people
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => setAsk(c.people ? "people" : "sign-in")}>
              Connect again or add a domain
            </Button>
            <Button variant="danger" size="sm" icon={Unlink} onClick={() => setAsk("off")}>
              Disconnect
            </Button>
          </div>
        </div>
      )}

      {(ask === "sign-in" || ask === "people") && (
        <PasswordPrompt
          title={ask === "people" ? "Connect Google with people" : "Connect Google sign-in"}
          description={ask === "people" ? "At Google, choose a Google Workspace administrator's account and leave the box about seeing your organization's users ticked." : "At Google, choose the account your school gave you."}
          action="Go to Google"
          hasPassword={hasPassword}
          onClose={() => setAsk(null)}
          run={connect(ask === "people")}
        />
      )}
      {ask === "off" && (
        <PasswordPrompt
          title="Disconnect Google?"
          description={
            <>
              Nobody can sign in with Google any more, and the list of people stops updating. Everyone stays in RealPass.
              {(c?.onlyWay ?? 0) > 0 && (
                <strong className="mt-2 block text-ink">
                  {people(c!.onlyWay)} {c!.onlyWay === 1 ? "has" : "have"} no password and won&apos;t be able to sign in until you send a sign-in link or a reset link.
                </strong>
              )}
            </>
          }
          action="Disconnect"
          danger
          hasPassword={hasPassword}
          onClose={() => setAsk(null)}
          run={disconnect}
        />
      )}
      {choosing && c && <ChoosePeople connected={c} onClose={() => setChoosing(false)} onDone={onChange} />}
    </Card>
  );
}

function Option({ title, text, button, primary, onClick }: { title: string; text: string; button: string; primary?: boolean; onClick: () => void }) {
  return (
    <div className="flex flex-col rounded-xl border border-line p-4">
      <h3 className="font-semibold text-ink">{title}</h3>
      <p className="mt-1 flex-1 text-[13px] text-ink-2">{text}</p>
      <Button className="mt-3 self-start" size="sm" variant={primary ? "primary" : "secondary"} onClick={onClick}>
        {button}
      </Button>
    </div>
  );
}

function Runs({ runs }: { runs: Run[] }) {
  if (!runs.length) return null;
  return (
    <div className="mt-4">
      <h4 className="text-[13px] font-semibold text-ink-2">Last updates</h4>
      <ul className="mt-1 divide-y divide-line text-[13px]">
        {runs.map((r) => (
          <li key={r.at} className="flex flex-wrap gap-x-3 py-1.5">
            <span className="tabular text-ink-3">{when(r.at)}</span>
            <span className="text-ink-2">{r.by}</span>
            <span className={`min-w-0 flex-1 basis-52 ${r.ok ? "text-ink" : "text-crit-ink"}`}>{r.ok ? `${r.added ?? 0} added, ${r.changed ?? 0} changed, ${r.left ?? 0} left${r.problemCount ? `, ${r.problemCount} need a look` : ""}` : (r.error ?? "Didn't finish. Nothing was changed.")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Two steps: what each Google folder means, then exactly what would happen. */
function ChoosePeople({ connected: c, onClose, onDone }: { connected: Connected; onClose: () => void; onDone: () => Promise<void> }) {
  const [look, setLook] = useState<GooglePreview | null>(null);
  const [choices, setChoices] = useState<Partial<Record<string, FolderChoice>>>(c.folders);
  const [inside, setInside] = useState(c.inside);
  const [nightly, setNightly] = useState(c.nightly);
  const [step, setStep] = useState<"folders" | "check" | "done">("folders");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const preview = useCallback(async (folder: string, folders: object, next: "folders" | "check") => {
    setBusy(true);
    setError(null);
    setSure(false);
    const r = await attempt<GooglePreview>("/api/connections", { action: "preview", provider: "google", inside: folder, folders });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    setLook(r.data);
    setStep(next);
  }, []);
  // Once, when the window opens: `connected` changes when the page behind it refreshes.
  const [first] = useState({ inside: c.inside, folders: c.folders });
  useEffect(() => {
    void Promise.resolve().then(() => preview(first.inside, first.folders, "folders"));
  }, [preview, first]);

  if (!look)
    return (
      <Modal title="People from Google" onClose={onClose}>
        {error ? <FormError>{error}</FormError> : <p role="status" className="text-sm text-ink-2">Asking Google for your list of people. For a large school this can take half a minute.</p>}
      </Modal>
    );

  // Folders above the ones with people, so a whole branch can be chosen in "Only this folder".
  const parents = [...new Set(["/", inside, ...look.folders.flatMap((f) => f.path.split("/").slice(1).map((_, i, a) => `/${a.slice(0, i + 1).join("/")}`))])].filter((p) => p === "/" || p !== "").sort();
  const { plan } = look;
  const changes = plan.add.length + plan.change.length + plan.leave.length;

  const apply = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt<GooglePreview>("/api/connections", { action: "apply", provider: "google", inside, folders: choices, nightly, sure, expect: { add: plan.add.length, change: plan.change.length, leave: plan.leave.length } });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    setLook(r.data);
    setStep("done");
    await onDone();
  };

  if (step === "done")
    return (
      <Modal title="Done" onClose={onClose}>
        <p className="text-sm text-ink">
          {people(plan.add.length)} added, {plan.change.length} updated, {plan.leave.length} removed. {plan.add.length > 0 && "They can sign in with Google now. Nobody needs a link."}
        </p>
        <p className="mt-2 text-sm text-ink-2">{nightly ? "RealPass checks again every night." : "Come back here to update again."}</p>
        <div className="mt-6 flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      </Modal>
    );

  if (step === "check")
    return (
      <Modal title="Check before changing anything" description="Nothing has been changed yet." onClose={onClose} size="lg">
        <p className="text-sm text-ink" data-testid="google-summary">
          <strong>{people(plan.add.length)}</strong> will be added, <strong>{plan.change.length}</strong> updated and <strong>{plan.leave.length}</strong> removed. {plan.same} already up to date.
        </p>
        <div className="mt-4 grid gap-2">
          <PlanList title="Will be removed" text="Not in the folders you chose any more. They lose access; their past passes stay." lines={plan.leave} open={look.tooMany} warn />
          <PlanList title="Left out" text="Something is missing or doesn't fit. Fix it in Google, or add them by hand." lines={plan.problems} open warn />
          <PlanList title="Needs a look" text="These people are fine to add, but something is not complete." lines={plan.notes} warn />
          <PlanList title="Will be added" text="New to RealPass." lines={plan.add} />
          <PlanList title="Will be updated" text="Already in RealPass." lines={plan.change} />
        </div>
        {look.tooMany && (
          <label className="mt-4 flex items-start gap-3 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4" />
            That is a lot of people. Yes, these {plan.leave.length} really left.
          </label>
        )}
        <div className="mt-3 border-t border-line">
          <Toggle checked={nightly} onChange={setNightly} label="Update every night" description="Adds new people and removes those who left. It stops and tells you here if many would be removed at once." />
        </div>
        <FormError>{error}</FormError>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => setStep("folders")}>
            Back to folders
          </Button>
          <Button disabled={busy || (look.tooMany && !sure)} onClick={() => void apply()}>
            {busy ? "Working…" : changes ? "Do it" : "Save"}
          </Button>
        </div>
      </Modal>
    );

  const suggested = look.folders.filter((f) => f.suggestion && !choices[f.path]);
  return (
    <Modal title="Who should be in RealPass?" description="Google sorts people into folders (organizational units). Choose what each folder is." onClose={onClose} size="lg">
      {parents.length > 2 && (
        <Field label="Only this folder" hint="If several schools share this Google Workspace, choose your school's own folder.">
          <Select
            value={inside}
            disabled={busy}
            onChange={(e) => {
              setInside(e.target.value);
              void preview(e.target.value, {}, "folders");
            }}
            className="h-11 w-full"
          >
            {parents.map((p) => (
              <option key={p} value={p}>
                {p === "/" ? "Everything" : p}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {suggested.length > 0 && (
        <Button className="mt-4" size="sm" variant="secondary" icon={FolderTree} onClick={() => setChoices({ ...choices, ...Object.fromEntries(suggested.map((f) => [f.path, f.suggestion!])) })}>
          Fill in {suggested.length} from the folder names
        </Button>
      )}
      <ul className="scroll-thin mt-3 max-h-[45vh] divide-y divide-line overflow-y-auto rounded-xl border border-line">
        {look.folders.map((f) => (
          <li key={f.path} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
            <div className="min-w-0 flex-1 basis-48">
              <div className="break-words text-sm font-medium text-ink">{f.path === "/" ? "Not in a folder" : f.path}</div>
              <div className="text-[13px] text-ink-3">{people(f.people)}</div>
            </div>
            <div className="w-full sm:w-52">
            <Select
              aria-label={`${f.path} is`}
              value={choices[f.path] ?? ""}
              onChange={(e) => {
                const next = { ...choices };
                if (e.target.value) next[f.path] = e.target.value as FolderChoice;
                else delete next[f.path];
                setChoices(next);
              }}
              className="h-10 w-full"
            >
              <option value="">Don&apos;t bring in</option>
              {(Object.keys(CHOICE) as FolderChoice[]).sort((a, b) => Number(!Number.isNaN(Number(a))) - Number(!Number.isNaN(Number(b)))).map((k) => (
                <option key={k} value={k}>
                  {CHOICE[k]}
                </option>
              ))}
            </Select>
            </div>
          </li>
        ))}
        {!look.folders.length && <li className="px-4 py-3 text-sm text-ink-3">Nobody in this folder has a working account.</li>}
      </ul>
      <p className="mt-3 text-[13px] text-ink-3">Google doesn&apos;t say who a student&apos;s homeroom teacher is. Students choose their class when they ask for a pass, or you can set it on the People page.</p>
      <FormError>{error}</FormError>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => void preview(inside, choices, "check")}>
          {busy ? "Asking Google…" : "See what would change"}
        </Button>
      </div>
    </Modal>
  );
}

/** Who somebody can sign in with, on their own account page. */
export function LinkedAccounts({ ways, hasPassword, onDone }: { ways: Provider[]; hasPassword: boolean; onDone: () => void }) {
  const toast = useToast();
  const [ask, setAsk] = useState<Provider | null>(null);
  if (!ways.length) return null;
  return (
    <Card title="Linked accounts" subtitle="Other ways to sign in to your RealPass account." icon={Link2}>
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
