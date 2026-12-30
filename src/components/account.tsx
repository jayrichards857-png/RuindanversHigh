"use client";

import { Copy, KeyRound, LaptopMinimal, Printer, ShieldCheck, Smartphone } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { AccountInfo } from "@/server/account";
import { api } from "@/state/demo";
import { LinkedAccounts } from "./connections";
import { Field, Modal, TextInput, useConfirm, useToast } from "./overlay";
import { Badge, Button, Card } from "./ui";

const OFFLINE = "Couldn't reach the HallTempo server. Check your connection and try again.";
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Runs a server action and says what went wrong in words. */
export async function attempt<T>(path: string, body: unknown): Promise<{ data: T; error?: undefined } | { data?: undefined; error: string }> {
  try {
    const r = await api<T>(path, body);
    return r.ok ? { data: r.data } : { error: r.data.error ?? "That didn't work. Please try again." };
  } catch {
    return { error: OFFLINE };
  }
}

export function FormError({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-sm font-medium text-crit-ink">
      {children}
    </p>
  ) : null;
}

/** A link or key that can't be shown again. */
export function OneTimeSecret({ label, value, note }: { label: string; value: string; note: string }) {
  const toast = useToast();
  return (
    <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50 p-3">
      <div className="text-[13px] font-semibold text-ink">{label}</div>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1.5 font-mono text-[12px] text-ink ring-1 ring-line">{value}</code>
        <Button
          variant="secondary"
          size="sm"
          icon={Copy}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(
              () => toast("Copied.", "good"),
              () => toast("Couldn't copy. Select the text and copy it.", "warn"),
            );
          }}
        >
          Copy
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-ink-3">{note}</p>
    </div>
  );
}

/** Asks for the password again before a sensitive change. `run` returns an error to show, or null when it worked. */
export function PasswordPrompt({ title, description, action, danger, hasPassword = true, onClose, run }: { title: string; description: ReactNode; action: string; danger?: boolean; hasPassword?: boolean; onClose: () => void; run: (password: string) => Promise<string | null> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(await run(password));
    setBusy(false);
  };
  return (
    <Modal title={title} description={description} onClose={onClose} size="sm">
      <form onSubmit={submit} className="grid gap-3">
        {hasPassword && (
          <Field label="Your own password" hint="To make sure it's really you.">
            <TextInput type="password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="h-11" />
          </Field>
        )}
        <FormError>{error}</FormError>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy}>
            {busy ? "One moment…" : action}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function useAccount() {
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await api<AccountInfo>("/api/account");
      if (r.ok) setInfo(r.data);
      setError(r.ok ? null : (r.data.error ?? "Couldn't load your account."));
    } catch {
      setError(OFFLINE);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  return { info, error, load };
}

/** Real schools: your password, two-step sign-in, and where you're signed in. */
export function YourAccount() {
  const { info, error, load } = useAccount();
  if (!info) return <LoadingCard error={error} onRetry={load} />;
  return (
    <div className="space-y-6">
      {info.hasPassword && <PasswordCard info={info} onDone={load} />}
      <LinkedAccounts ways={info.signsInWith} hasPassword={info.hasPassword} onDone={load} />
      <TwoStepCard info={info} onDone={load} />
      <SessionsCard info={info} onDone={load} />
    </div>
  );
}

/** Just the two-step part, for someone who must set it up before going on. */
export function TwoStepOnly({ onDone }: { onDone: () => void }) {
  const { info, error, load } = useAccount();
  if (!info) return <LoadingCard error={error} onRetry={load} />;
  return <TwoStepCard info={info} onDone={load} onFinished={onDone} />;
}

function LoadingCard({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <Card title="Your account" icon={KeyRound}>
      {error ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormError>{error}</FormError>
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-sm text-ink-3">Loading…</p>
      )}
    </Card>
  );
}

function PasswordCard({ info, onDone }: { info: AccountInfo; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ password: "", next: "", again: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.next !== f.again) return setError("The two new passwords don't match.");
    setBusy(true);
    const r = await attempt("/api/account/password", { password: f.password, next: f.next });
    setBusy(false);
    if (r.error) return setError(r.error);
    setError(null);
    setF({ password: "", next: "", again: "" });
    setOpen(false);
    toast("Password changed. You're signed out on every other device.");
    onDone();
  };
  const input = (key: keyof typeof f, autoComplete: string) => <TextInput type="password" required value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} autoComplete={autoComplete} className="h-11" />;
  return (
    <Card title="Password" icon={KeyRound} subtitle={`${info.email}${info.passwordChangedAt ? ` · last changed ${when(info.passwordChangedAt)}` : ""}`} action={!open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Change password</Button>}>
      {open ? (
        <form onSubmit={submit} className="grid max-w-md gap-3">
          <Field label="Current password">{input("password", "current-password")}</Field>
          <Field label="New password" hint="At least 10 characters, with a letter and a number. A few unrelated words work well.">
            {input("next", "new-password")}
          </Field>
          <Field label="New password again">{input("again", "new-password")}</Field>
          <FormError>{error}</FormError>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save new password"}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-ink-2">Nobody else can see your password, not even an administrator. Changing it signs you out everywhere else.</p>
      )}
    </Card>
  );
}

function TwoStepCard({ info, onDone, onFinished }: { info: AccountInfo; onDone: () => void; onFinished?: () => void }) {
  const toast = useToast();
  const [ask, setAsk] = useState<"start" | "off" | "new-codes" | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const t = info.twoStep;
  const run = async (password: string) => {
    const r = await attempt<{ secret: string; qr: string; codes: string[] }>("/api/account/two-step", { action: ask, password });
    if (r.error) return r.error;
    setAsk(null);
    if (ask === "start") setSetup(r.data!);
    else if (ask === "new-codes") setCodes(r.data!.codes);
    else toast("Two-step sign-in is off.");
    if (ask !== "start") onDone();
    return null;
  };
  return (
    <Card
      title="Two-step sign-in"
      icon={ShieldCheck}
      subtitle="Asks for a code from your phone after your password, so a stolen password is not enough."
      action={<Badge tone={t.on ? "good" : t.required ? "warn" : "neutral"}>{t.on ? "On" : t.required ? "Required" : "Off"}</Badge>}
    >
      {setup ? (
        <TwoStepSetup
          setup={setup}
          onCodes={(c) => {
            setSetup(null);
            setCodes(c);
            onDone();
          }}
        />
      ) : codes ? (
        <RecoveryCodes
          codes={codes}
          onDone={() => {
            setCodes(null);
            onFinished?.();
          }}
        />
      ) : t.on ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            You have {t.recoveryCodesLeft} recovery {t.recoveryCodesLeft === 1 ? "code" : "codes"} left. They get you in if you lose your phone.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAsk("new-codes")}>
              Make new recovery codes
            </Button>
            {!t.required && (
              <Button size="sm" variant="danger" onClick={() => setAsk("off")}>
                Turn off
              </Button>
            )}
          </div>
          {t.required && <p className="text-xs text-ink-3">Your school requires it, so it can&apos;t be turned off here. Lost your phone? Ask an administrator.</p>}
        </div>
      ) : t.available ? (
        <Button icon={Smartphone} onClick={() => setAsk("start")}>
          Turn on two-step sign-in
        </Button>
      ) : (
        <p className="text-sm text-ink-3">Not available yet: this HallTempo server hasn&apos;t been set up for it. Whoever runs the server can turn it on.</p>
      )}
      {ask && (
        <PasswordPrompt
          title={ask === "start" ? "Turn on two-step sign-in" : ask === "off" ? "Turn off two-step sign-in?" : "Make new recovery codes?"}
          description={ask === "start" ? "You'll need a phone with an authenticator app, such as Google Authenticator or Microsoft Authenticator." : ask === "off" ? "Your password alone will be enough to sign in." : "Your old recovery codes stop working."}
          action={ask === "start" ? "Continue" : ask === "off" ? "Turn off" : "Make new codes"}
          danger={ask === "off"}
          hasPassword={info.hasPassword}
          onClose={() => setAsk(null)}
          run={run}
        />
      )}
    </Card>
  );
}

function TwoStepSetup({ setup, onCodes }: { setup: { secret: string; qr: string }; onCodes: (codes: string[]) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt<{ codes: string[] }>("/api/account/two-step", { action: "confirm", code });
    setBusy(false);
    if (r.error) return setError(r.error);
    onCodes(r.data!.codes);
  };
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[180px_1fr]">
      {/* eslint-disable-next-line @next/next/no-img-element -- made by our server for this person, not a file */}
      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qr)}`} alt="QR code for your authenticator app" className="size-[180px] rounded-lg border border-line bg-white" />
      <div className="grid content-start gap-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
          <li>Open your authenticator app and scan this picture.</li>
          <li>Type the 6 digits it shows.</li>
        </ol>
        <p className="text-xs text-ink-3">
          Can&apos;t scan? Type this key into the app: <code className="select-all break-all font-mono text-ink">{setup.secret}</code>
        </p>
        <Field label="6-digit code" className="max-w-[200px]">
          <TextInput inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} className="h-11 font-mono tracking-widest" />
        </Field>
        <FormError>{error}</FormError>
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? "Checking…" : "Turn on"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const toast = useToast();
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">
        <strong>Save these recovery codes now.</strong> They won&apos;t be shown again. Each one works once, if you lose your phone. Keep them on paper or in a password manager, not on that phone.
      </p>
      <ul className="grid gap-1.5 rounded-xl bg-canvas p-4 font-mono text-sm text-ink sm:grid-cols-2" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" icon={Copy} onClick={() => void navigator.clipboard?.writeText(codes.join("\n")).then(() => toast("Copied."), () => toast("Couldn't copy. Select the text and copy it.", "warn"))}>
          Copy
        </Button>
        <Button variant="secondary" size="sm" icon={Printer} onClick={() => window.print()}>
          Print
        </Button>
        <Button size="sm" onClick={onDone}>
          I saved them
        </Button>
      </div>
    </div>
  );
}

function SessionsCard({ info, onDone }: { info: AccountInfo; onDone: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const end = async (body: { id?: string }, done: string) => {
    const r = await attempt("/api/account/sessions", body);
    toast(r.error ?? done, r.error ? "warn" : "good");
    onDone();
  };
  const others = info.sessions.filter((s) => !s.current);
  return (
    <Card
      title="Where you're signed in"
      icon={LaptopMinimal}
      subtitle="If you don't recognise one, end it and change your password."
      action={
        others.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              const r = await confirm({ title: "Sign out everywhere else?", body: "Every other computer and phone will need your password again. You stay signed in here.", confirmLabel: "Sign out everywhere else" });
              if (r.ok) await end({}, "Signed out everywhere else.");
            }}
          >
            Sign out everywhere else
          </Button>
        )
      }
    >
      <ul className="divide-y divide-line">
        {info.sessions.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-ink">
                {s.device} {s.current && <Badge tone="brand">This device</Badge>}
              </div>
              <div className="text-xs text-ink-3">
                Signed in {when(s.since)} · last used {when(s.lastSeenAt)}
                {s.network && ` · network ${s.network}`}
              </div>
            </div>
            {!s.current && (
              <Button variant="ghost" size="sm" aria-label={`Sign out ${s.device}`} onClick={() => end({ id: s.id }, "Signed out.")}>
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
