"use client";

import { ArrowLeft, Footprints, GraduationCap, KeyRound, Presentation, School, ShieldCheck, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DEMO_SCHOOLS, isDemoCode, type DemoCode } from "@/lib/demo-schools";
import { PROVIDER_NAME, SIGN_IN_BUTTON, SIGN_IN_PROBLEM, problemText, type Provider } from "@/lib/providers";
import type { Role } from "@/lib/types";
import { siteHref } from "@/site/links";
import { api } from "@/state/demo";
import { attempt, FormError } from "./account";
import { BrandMark } from "./brand";
import { Field, TextInput } from "./overlay";
import { Badge, Button } from "./ui";

/** What the server says about a school code. */
interface Found {
  code: string;
  name: string;
  demo: boolean;
  /** This server can email password reset links. */
  emailReset: boolean;
  signInWith: Provider[];
}

const ROLES: { role: Role; label: string; icon: LucideIcon; hint: string }[] = [
  { role: "student", label: "Student", icon: GraduationCap, hint: "Request a pass and check back in" },
  { role: "teacher", label: "Teacher", icon: Presentation, hint: "Approve requests and confirm returns" },
  { role: "monitor", label: "Hall monitor", icon: Footprints, hint: "Check passes and tell the office" },
  { role: "admin", label: "Administrator", icon: ShieldCheck, hint: "Bathrooms, alerts, rules and reports" },
];

/**
 * School selection: open one of the three demo schools, or find a real school
 * by its code and sign in. A code only identifies the school; real schools
 * still need each person's own account.
 */
export function SchoolPicker({
  mode,
  message,
  school,
  demos,
  onDemo,
  onSignedIn,
}: {
  mode: "server" | "local";
  /** This server has the demo schools. */
  demos: boolean;
  message?: string;
  /** Go straight to signing in to this school (after being signed out of it). */
  school?: string;
  onDemo: (code: DemoCode, role: Role) => Promise<string | null>;
  onSignedIn: () => void;
}) {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Errors from the school-code box are shown next to it, not at the top.
  const [codeError, setCodeError] = useState(false);
  const [named] = useState(() => school ?? new URLSearchParams(window.location.search).get("school"));
  /** Someone who came for a real school doesn't have to scroll past the demo schools. */
  const direct = Boolean(named && !isDemoCode(named));
  const [back] = useState(takeReturn);

  const open = async (c: DemoCode, role: Role) => {
    setBusy(`${c}:${role}`);
    setError(null);
    setCodeError(false);
    const err = await onDemo(c, role);
    if (err) {
      setError(err);
      setBusy(null);
    }
  };

  const lookup = async (e?: FormEvent, typed = code) => {
    e?.preventDefault();
    const c = typed.trim().toUpperCase();
    setError(null);
    setFound(null);
    setCodeError(true);
    if (!c) return setError("Enter your school code.");
    if (mode === "local") {
      if (isDemoCode(c)) setFound({ code: c, name: DEMO_SCHOOLS.find((s) => s.code === c)!.name, demo: true, emailReset: false, signInWith: [] });
      else setError("This offline preview only includes the three demo schools. Real schools sign in on a HallTempo server.");
      return;
    }
    setBusy("lookup");
    try {
      const r = await api<Found>(`/api/schools/lookup?code=${encodeURIComponent(c)}`);
      if (r.ok) setFound(r.data);
      else setError(r.data.error ?? "No school uses that code.");
    } catch {
      setError("Couldn't reach the HallTempo server.");
    } finally {
      setBusy(null);
    }
  };

  // A link can name the school (/app?school=CODE). That only saves typing the code.
  const linked = useRef(false);
  useEffect(() => {
    const c = named;
    if (!c || linked.current) return;
    linked.current = true;
    void Promise.resolve().then(() => {
      setCode(c.slice(0, 40));
      return lookup(undefined, c);
    });
  });

  const ready = direct && found && !found.demo;
  const byCode = (
    <section aria-labelledby="school-code" className="max-w-xl rounded-2xl border border-line bg-white p-5 shadow-sm sm:p-6">
      <h2 id="school-code" className="flex items-center gap-2 font-display text-xl font-bold text-ink">
        <KeyRound className="size-5 text-ink-3" aria-hidden /> {ready ? found.name : "Enter a school code"}
      </h2>
      {!ready && (
        <>
          <p className="mt-1 text-sm text-ink-3">Your school code tells HallTempo which school you belong to. Real schools then ask for your own email and password.</p>
          <form onSubmit={lookup} className="mt-4 flex flex-wrap items-end gap-2">
            <Field label="School code" className="min-w-0 flex-1">
              <TextInput value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. RPS-DEMO-1042" autoComplete="off" autoCapitalize="characters" className="h-11 font-mono uppercase" />
            </Field>
            <Button type="submit" className="h-11" disabled={busy !== null}>
              {busy === "lookup" ? "Checking…" : "Continue"}
            </Button>
          </form>
        </>
      )}
      {codeError && error && (
        <p role="alert" className="mt-3 text-sm font-medium text-crit-ink">
          {error}
        </p>
      )}
      {found?.demo && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="text-sm text-ink">
            <strong>{found.name}</strong> is a demo school. Choose who to be:
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {ROLES.map((r) => (
              <Button key={r.role} variant="secondary" icon={r.icon} className="h-11" disabled={busy !== null} onClick={() => open(found.code as DemoCode, r.role)}>
                {r.label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {found && !found.demo && <SignInForm school={found} back={back} onSignedIn={onSignedIn} />}
      {ready && (
        <button type="button" className="mt-4 text-sm font-semibold text-brand-700 hover:underline" onClick={() => (setFound(null), setCode(""))}>
          Not your school?
        </button>
      )}
      {demos && !ready && <p className="mt-4 text-xs text-ink-3">Demo codes open fictional demo schools only. They are not passwords and never open a real school.</p>}
    </section>
  );
  const demoList = demos && (
    <section aria-labelledby="demo-schools">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="demo-schools" className="font-display text-xl font-bold text-ink">
          Demo schools
        </h2>
        <Badge tone="warn">Fictional data</Badge>
      </div>
      <p className="mt-1 text-sm text-ink-3">Each demo school has its own people, bathrooms, passes and rules. Nothing from one school appears in another.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {DEMO_SCHOOLS.map((s) => (
          <article key={s.code} className="flex flex-col rounded-2xl border border-line bg-white p-5 shadow-sm" aria-label={s.name}>
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-white">
                <School className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-lg font-bold leading-tight text-ink">{s.name}</h3>
                <div className="mt-0.5 font-mono text-xs text-ink-3">{s.code}</div>
              </div>
            </div>
            <p className="mt-3 text-sm text-ink-2">{s.tagline}</p>
            <ul className="mt-2 space-y-1 text-[13px] text-ink-3">
              {s.rules.map((r) => (
                <li key={r}>· {r}</li>
              ))}
            </ul>
            <div className="mt-4 grid gap-2">
              {ROLES.map((r) => (
                <Button
                  key={r.role}
                  variant={r.role === "student" ? "primary" : "secondary"}
                  icon={r.icon}
                  className="h-11 w-full justify-start"
                  disabled={busy !== null}
                  aria-label={`Open ${s.name} as ${r.label.toLowerCase()}`}
                  onClick={() => open(s.code, r.role)}
                >
                  {busy === `${s.code}:${r.role}` ? "Opening…" : `Open as ${r.label.toLowerCase()}`}
                </Button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4 sm:px-6">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold text-navy-900">HallTempo</span>
          <a href={siteHref("/")} className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> Back to website
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">{direct || !demos ? "Sign in to your school" : "Choose your school"}</h1>
        <p className="mt-2 max-w-2xl text-[15px] text-ink-2">
          {direct || !demos ? "Your school decides who has an account. Ask the office if you don't have one yet." : "Open a demo school to try HallTempo with fictional people and simulated sensors, or enter your school's code to sign in."}
        </p>
        {mode === "local" && (
          <p className="mt-3 max-w-2xl rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
            <strong>Offline preview.</strong> This copy has no server, so each demo school is saved in this browser only. The full version keeps every school on the HallTempo server and works across devices.
          </p>
        )}
        {back.problem && !direct && (
          <p role="alert" className="mt-4 max-w-2xl rounded-lg border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
            {back.problem}
          </p>
        )}
        {(message || (error && !codeError)) && (
          <p role="alert" className="mt-4 max-w-2xl rounded-lg border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
            {codeError ? message : (error ?? message)}
          </p>
        )}

        <div className="mt-8 grid gap-10">
          {direct ? byCode : demoList}
          {direct ? demoList : byCode}
        </div>
      </main>
    </div>
  );
}

/** What Google or Clever sent back, taken out of the address so that it isn't used or shown twice. */
function takeReturn(): { step: string | null; link: Provider | null; problem: string | null } {
  const url = new URL(window.location.href);
  const known = (v: string | null): Provider | null => (v === "google" || v === "clever" ? v : null);
  const [code, provider] = [url.searchParams.get("problem"), known(url.searchParams.get("with"))];
  const back = { step: /^#step=([\w-]{20,200})$/.exec(url.hash)?.[1] ?? null, link: known(url.searchParams.get("link")), problem: code && provider ? problemText(SIGN_IN_PROBLEM, code, provider) : null };
  if (!back.step && !back.link && !back.problem) return back;
  for (const k of ["problem", "with", "link"]) url.searchParams.delete(k);
  url.hash = "";
  window.history.replaceState(null, "", url);
  return back;
}

function SignInForm({ school, back, onSignedIn }: { school: Found; back: ReturnType<typeof takeReturn>; onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(back.step);
  const [link, setLink] = useState<Provider | null>(back.link);
  const [forgot, setForgot] = useState(false);
  const [error, setError] = useState<string | null>(back.problem);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await attempt<{ needCode?: boolean; challenge: string }>(link ? "/api/auth/link" : "/api/auth/login", link ? { password } : { code: school.code, email, password });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    setPassword("");
    if (r.data.needCode) setChallenge(r.data.challenge);
    else onSignedIn();
  };
  if (challenge)
    return (
      <CodeForm
        challenge={challenge}
        onSignedIn={onSignedIn}
        onBack={(message) => {
          setChallenge(null);
          setError(message ?? null);
        }}
      />
    );
  const go = async (provider: Provider) => {
    setBusy(true);
    setError(null);
    const r = await attempt<{ url: string }>("/api/auth/start", { provider, code: school.code });
    if (r.error === undefined) return window.location.assign(r.data.url);
    setError(r.error);
    setBusy(false);
  };
  if (link && !forgot)
    return (
      <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
        <p className="text-sm text-ink">
          <strong>One time only: type your HallTempo password.</strong> You already have an account at {school.name}. This shows that it&apos;s yours. After this, {PROVIDER_NAME[link]} is enough.
        </p>
        <Field label="Your HallTempo password">
          <TextInput type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11" />
        </Field>
        <FormError>{error}</FormError>
        <Button type="submit" className="h-11" disabled={busy}>
          {busy ? "Linking…" : `Link ${PROVIDER_NAME[link]} and sign in`}
        </Button>
        <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold text-brand-700">
          <button type="button" className="hover:underline" onClick={() => setForgot(true)}>
            Forgot your password?
          </button>
          <button type="button" className="hover:underline" onClick={() => (setLink(null), setError(null))}>
            Not now
          </button>
        </div>
      </form>
    );
  if (forgot) return <ForgotForm school={school} email={email} onBack={() => setForgot(false)} />;
  return (
    <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
      <p className="text-sm text-ink">
        Sign in to <strong>{school.name}</strong>
      </p>
      {school.signInWith.length > 0 && (
        <>
          {school.signInWith.map((p) => (
            <Button key={p} variant="secondary" className="h-11 gap-3" disabled={busy} onClick={() => void go(p)}>
              {p === "google" && <GoogleMark />} {SIGN_IN_BUTTON[p]}
            </Button>
          ))}
          <p className="flex items-center gap-3 text-xs text-ink-3 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or with your password</p>
        </>
      )}
      <Field label="Email">
        <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required className="h-11" />
      </Field>
      <Field label="Password">
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11" />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
        <span>New to HallTempo? Your administrator sends you an invitation link.</span>
        <button type="button" onClick={() => setForgot(true)} className="text-sm font-semibold text-brand-700 hover:underline">
          Forgot your password?
        </button>
      </div>
    </form>
  );
}

/** Google's own mark, as its sign-in button guidelines ask for. */
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

function CodeForm({ challenge, onSignedIn, onBack }: { challenge: string; onSignedIn: () => void; onBack: (message?: string) => void }) {
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await attempt("/api/auth/verify", { challenge, code });
    setBusy(false);
    if (r.error === undefined) return onSignedIn();
    if (r.error.includes("too long")) return onBack(r.error);
    setError(r.error);
  };
  return (
    <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
      <p className="text-sm text-ink">{recovery ? "Type one of the recovery codes you saved. It works once." : "Open your authenticator app and type the 6-digit code for HallTempo."}</p>
      <Field label={recovery ? "Recovery code" : "6-digit code"}>
        <TextInput key={String(recovery)} autoFocus required value={code} onChange={(e) => setCode(e.target.value)} inputMode={recovery ? "text" : "numeric"} autoComplete="one-time-code" className="h-11 font-mono tracking-widest" />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Checking…" : "Continue"}
      </Button>
      <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold text-brand-700">
        <button
          type="button"
          className="hover:underline"
          onClick={() => {
            setRecovery(!recovery);
            setCode("");
            setError(null);
          }}
        >
          {recovery ? "Use the app instead" : "Lost your phone? Use a recovery code"}
        </button>
        <button type="button" className="hover:underline" onClick={() => onBack()}>
          Start again
        </button>
      </div>
    </form>
  );
}

function ForgotForm({ school, email: typed, onBack }: { school: Found; email: string; onBack: () => void }) {
  const [email, setEmail] = useState(typed);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt("/api/auth/forgot", { code: school.code, email });
    setBusy(false);
    setError(r.error ?? null);
    setSent(r.error === undefined);
  };
  const back = (
    <button type="button" onClick={onBack} className="justify-self-start text-sm font-semibold text-brand-700 hover:underline">
      Back to sign in
    </button>
  );
  if (!school.emailReset)
    return (
      <div className="mt-5 grid gap-3 border-t border-line pt-4 text-sm text-ink-2">
        <p>
          <strong className="text-ink">Ask a HallTempo administrator at {school.name}.</strong> They can make you a link to set a new password, in People and devices.
        </p>
        <p>Are you the only administrator? The person who runs your HallTempo server can make the link.</p>
        {back}
      </div>
    );
  if (sent)
    return (
      <div className="mt-5 grid gap-3 border-t border-line pt-4 text-sm text-ink-2" role="status">
        <p>
          <strong className="text-ink">Check your email.</strong> If {email} has an account at {school.name}, a link is on its way. It works for one hour. Nothing after a few minutes? Look in spam, or ask your administrator.
        </p>
        {back}
      </div>
    );
  return (
    <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
      <p className="text-sm text-ink">We&apos;ll email you a link to set a new password.</p>
      <Field label="Your school email">
        <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required className="h-11" />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Sending…" : "Email me a link"}
      </Button>
      {back}
    </form>
  );
}
