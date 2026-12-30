"use client";

/** The parts that the Google and the Clever card in Settings share. */
import { CircleAlert, Link2, RefreshCw, Unlink } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { attempt, FormError, PasswordPrompt } from "@/components/account";
import { Modal, useToast } from "@/components/overlay";
import { PlanList, people } from "@/components/roster";
import { Badge, Button, Card, Toggle } from "@/components/ui";
import { PROVIDER_NAME, SIGN_IN_BUTTON, type Provider } from "@/lib/providers";
import type { Preview, listConnections } from "@/server/connections";
import { useSession } from "@/state/demo";

export type Status<P extends Provider> = Awaited<ReturnType<typeof listConnections>>[P];
export type Connected<P extends Provider> = NonNullable<Status<P>["connected"]>;

/** Where the cards send their questions: to the server, or in a demo school to the example. */
export interface Link {
  call: <T>(body: Record<string, unknown>) => ReturnType<typeof attempt<T>>;
  /** Everything on the page is made up, and every window has to say so. */
  example: boolean;
}
const LinkContext = createContext<Link>({ call: (body) => attempt("/api/connections", body), example: false });
export const ProviderLink = LinkContext.Provider;
export const useProviderLink = () => useContext(LinkContext);

/** For the windows that open over the page and hide its banner. */
export function ExampleNote() {
  return useProviderLink().example ? <p className="mb-4 rounded-lg bg-navy-900 px-3 py-2 text-[13px] text-white">Example with made-up people. Nothing comes from Clever, and nobody is added.</p> : null;
}

/** What the window says before somebody is sent to Google or Clever. */
export interface Connect {
  title: string;
  description: string;
  /** Sent along, for example which access to ask for. */
  body?: object;
}

export const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * One provider: not set up on this server, not connected yet (`offer`), or
 * connected (`facts`, the sign-in switch, `list`, and disconnecting).
 */
export function ProviderCard<P extends Provider>({ provider, title, subtitle, status: s, onChange, again, offer, facts, list }: {
  provider: P;
  title: string;
  subtitle: string;
  status: Status<P>;
  onChange: () => Promise<void>;
  /** Connecting once more, from the bottom of the card. */
  again: { label: string; connect: Connect };
  offer: (go: (c: Connect) => void) => ReactNode;
  facts: (c: Connected<P>) => { label: string; value: string }[];
  list: (c: Connected<P>, go: (c: Connect) => void) => ReactNode;
}) {
  const session = useSession();
  const { call, example } = useProviderLink();
  const hasPassword = session.hasPassword && !example;
  const toast = useToast();
  const [ask, setAsk] = useState<Connect | "off" | null>(null);
  const name = PROVIDER_NAME[provider];
  const c = s.connected as Connected<P> | null;

  const connect = (body: object) => async (password: string) => {
    const r = await call<{ url: string }>({ action: "connect", provider, ...body, password });
    if (r.error !== undefined) return r.error;
    if (example) {
      setAsk(null);
      await onChange();
    } else window.location.assign(r.data.url);
    return null;
  };
  const disconnect = async (password: string) => {
    const r = await call<{ revoked: boolean }>({ action: "disconnect", provider, password });
    if (r.error !== undefined) return r.error;
    toast(example ? "The example is disconnected." : r.data.revoked ? `${name} is disconnected.` : `${name} is disconnected here, but ${name} didn't confirm. Also remove HallTempo in your ${name} account's settings, under third-party connections.`, r.data.revoked ? "good" : "warn");
    setAsk(null);
    await onChange();
    return null;
  };
  const setSignIn = async (on: boolean) => {
    const r = await call({ action: "sign-in", provider, on });
    if (r.error !== undefined) toast(r.error, "warn");
    await onChange();
  };

  return (
    <Card title={title} subtitle={subtitle} icon={Link2} action={<Badge tone={!c || example ? "muted" : c.problem ? "warn" : "good"}>{example ? "Example" : !c ? "Not connected" : c.problem ? "Needs a look" : "Connected"}</Badge>}>
      {s.testStandIn && <p className="mb-4 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink">This server uses a test stand-in, not the real {name}.</p>}
      {!s.available ? (
        <p className="text-sm text-ink-2">
          <strong className="text-ink">Not set up on this server.</strong> The person who runs HallTempo has to register it with {name} first. The steps are in <code className="font-mono text-[13px]">docs/{provider}.md</code>. Until then people sign in another way.
        </p>
      ) : !c ? (
        <div className="space-y-4 text-sm text-ink-2">{offer(setAsk)}</div>
      ) : (
        <div className="space-y-4">
          {c.problem && (
            <p role="alert" className="flex items-start gap-2.5 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-ink">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn-ink" aria-hidden />
              {c.problem}
            </p>
          )}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            {[...facts(c), { label: "Connected", value: `${when(c.at)} by ${c.by}, with ${c.account}` }].map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-ink-3">{f.label}</dt>
                <dd className="break-words text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
          <div className="border-t border-line">
            <Toggle checked={c.signIn} onChange={(on) => void setSignIn(on)} label={SIGN_IN_BUTTON[provider]} description="Shows the button on your school's sign-in page. Two-step sign-in in HallTempo still applies." />
          </div>
          <div className="border-t border-line pt-4">
            <h3 className="text-sm font-semibold text-ink">People from {name}</h3>
            {list(c, setAsk)}
            <Runs runs={s.runs as unknown as Run[]} />
          </div>
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => setAsk(again.connect)}>
              {again.label}
            </Button>
            <Button variant="danger" size="sm" icon={Unlink} onClick={() => setAsk("off")}>
              Disconnect
            </Button>
          </div>
        </div>
      )}

      {ask && ask !== "off" && <PasswordPrompt title={ask.title} description={example ? `In a real school you type your password, log in to ${name} with your own account, and come back here. The example skips that.` : ask.description} action={example ? "Show what comes next" : `Go to ${name}`} hasPassword={hasPassword} onClose={() => setAsk(null)} run={connect(ask.body ?? {})} />}
      {ask === "off" && (
        <PasswordPrompt
          title={`Disconnect ${name}?`}
          description={
            <>
              Nobody can sign in with {name} any more, and the list of people stops updating. Everyone stays in HallTempo.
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
    </Card>
  );
}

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

/**
 * The last two steps of bringing people in: exactly what would happen, and
 * that it was done. `choice` is what was picked in the step before.
 */
export function CheckAndApply<L extends Preview>({ provider, look, choice, nightly: before, title, left, back, onClose, onDone }: {
  provider: Provider;
  look: L;
  choice: object;
  nightly: boolean;
  title: string;
  /** Why people would be removed. */
  left: string;
  /** Left out if there is nothing to go back to. */
  back?: { label: string; go: () => void };
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { call, example } = useProviderLink();
  const [nightly, setNightly] = useState(before);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Preview["plan"] | null>(null);
  const { plan, tooMany } = look;
  const name = PROVIDER_NAME[provider];

  const apply = async () => {
    setBusy(true);
    setError(null);
    const r = await call<Preview>({ action: "apply", provider, ...choice, nightly, sure, expect: { add: plan.add.length, change: plan.change.length, leave: plan.leave.length } });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    setDone(r.data.plan);
    await onDone();
  };

  if (done)
    return (
      <Modal title={example ? "Done (example)" : "Done"} onClose={onClose}>
        <ExampleNote />
        <p className="text-sm text-ink">
          {example && "In a real school: "}
          {people(done.add.length)} added, {done.change.length} updated, {done.leave.length} removed. {done.add.length > 0 && `They can sign in with ${name} now. Nobody needs a link.`}
        </p>
        <p className="mt-2 text-sm text-ink-2">{nightly ? "HallTempo checks again every night." : "Come back here to update again."}</p>
        <div className="mt-6 flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      </Modal>
    );
  return (
    <Modal title={title} description="Nothing has been changed yet." onClose={onClose} size="lg">
      <ExampleNote />
      <p className="text-sm text-ink" data-testid={`${provider}-summary`}>
        <strong>{people(plan.add.length)}</strong> will be added, <strong>{plan.change.length}</strong> updated and <strong>{plan.leave.length}</strong> removed. {plan.same} already up to date.
      </p>
      <div className="mt-4 grid gap-2">
        <PlanList title="Will be removed" text={`${left} They lose access; their past passes stay.`} lines={plan.leave} open={tooMany} warn />
        <PlanList title="Left out" text={`Something is missing or doesn't fit. Fix it in ${name}, or add them by hand.`} lines={plan.problems} open warn />
        <PlanList title="Needs a look" text="These people are fine to add, but something is not complete." lines={plan.notes} warn />
        <PlanList title="Will be added" text="New to HallTempo." lines={plan.add} />
        <PlanList title="Will be updated" text="Already in HallTempo." lines={plan.change} />
      </div>
      {tooMany && (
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
        {back && (
          <Button variant="secondary" disabled={busy} onClick={back.go}>
            {back.label}
          </Button>
        )}
        <Button disabled={busy || (tooMany && !sure)} onClick={() => void apply()}>
          {busy ? "Working…" : plan.add.length + plan.change.length + plan.leave.length ? "Do it" : "Save"}
        </Button>
      </div>
    </Modal>
  );
}
