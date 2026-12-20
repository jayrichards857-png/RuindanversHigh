"use client";

import { ArrowLeft, GraduationCap, KeyRound, Presentation, School, ShieldCheck, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { DEMO_SCHOOLS, isDemoCode, type DemoCode } from "@/lib/demo-schools";
import type { Role } from "@/lib/types";
import { siteHref } from "@/site/links";
import { api } from "@/state/demo";
import { BrandMark } from "./brand";
import { Field, TextInput } from "./overlay";
import { Badge, Button, cx } from "./ui";

const ROLES: { role: Role; label: string; icon: LucideIcon; hint: string }[] = [
  { role: "student", label: "Student", icon: GraduationCap, hint: "Request a pass and check back in" },
  { role: "teacher", label: "Teacher", icon: Presentation, hint: "Approve requests and confirm returns" },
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
  onDemo,
  onSignedIn,
}: {
  mode: "server" | "local";
  message?: string;
  onDemo: (code: DemoCode, role: Role) => Promise<string | null>;
  onSignedIn: () => void;
}) {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<{ code: string; name: string; demo: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Errors from the school-code box are shown next to it, not at the top.
  const [codeError, setCodeError] = useState(false);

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

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    setError(null);
    setFound(null);
    setCodeError(true);
    if (!c) return setError("Enter your school code.");
    if (mode === "local") {
      if (isDemoCode(c)) setFound({ code: c, name: DEMO_SCHOOLS.find((s) => s.code === c)!.name, demo: true });
      else setError("This offline preview only includes the three demo schools. Real schools sign in on a RealPass server.");
      return;
    }
    setBusy("lookup");
    try {
      const r = await api<{ code: string; name: string; demo: boolean }>(`/api/schools/lookup?code=${encodeURIComponent(c)}`);
      if (r.ok) setFound(r.data);
      else setError(r.data.error ?? "No school uses that code.");
    } catch {
      setError("Couldn't reach the RealPass server.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4 sm:px-6">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold text-navy-900">RealPass</span>
          <a href={siteHref("/")} className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> Back to website
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">Choose your school</h1>
        <p className="mt-2 max-w-2xl text-[15px] text-ink-2">
          Open a demo school to try RealPass with fictional people and simulated sensors, or enter your school&apos;s code to sign in.
        </p>
        {mode === "local" && (
          <p className="mt-3 max-w-2xl rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
            <strong>Offline preview.</strong> This copy has no server, so each demo school is saved in this browser only. The full version keeps every school on the RealPass server and works across devices.
          </p>
        )}
        {(message || (error && !codeError)) && (
          <p role="alert" className="mt-4 max-w-2xl rounded-lg border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
            {codeError ? message : (error ?? message)}
          </p>
        )}

        <section aria-labelledby="demo-schools" className="mt-8">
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

        <section aria-labelledby="school-code" className="mt-10 max-w-xl rounded-2xl border border-line bg-white p-5 shadow-sm sm:p-6">
          <h2 id="school-code" className="flex items-center gap-2 font-display text-xl font-bold text-ink">
            <KeyRound className="size-5 text-ink-3" aria-hidden /> Enter a school code
          </h2>
          <p className="mt-1 text-sm text-ink-3">Your school code tells RealPass which school you belong to. Real schools then ask for your own email and password.</p>
          <form onSubmit={lookup} className="mt-4 flex flex-wrap items-end gap-2">
            <Field label="School code" className="min-w-0 flex-1">
              <TextInput value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. RPS-DEMO-1042" autoComplete="off" autoCapitalize="characters" className="h-11 font-mono uppercase" />
            </Field>
            <Button type="submit" className="h-11" disabled={busy !== null}>
              {busy === "lookup" ? "Checking…" : "Continue"}
            </Button>
          </form>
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
          {found && !found.demo && <SignInForm school={found} onSignedIn={onSignedIn} />}
          <p className="mt-4 text-xs text-ink-3">Demo codes open fictional demo schools only. They are not passwords and never open a real school.</p>
        </section>
      </main>
    </div>
  );
}

function SignInForm({ school, onSignedIn }: { school: { code: string; name: string }; onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/auth/login", { code: school.code, email, password });
      if (r.ok) onSignedIn();
      else setError(r.data.error ?? "Couldn't sign in.");
    } catch {
      setError("Couldn't reach the RealPass server.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-line pt-4">
      <p className="text-sm text-ink">
        Sign in to <strong>{school.name}</strong>
      </p>
      <Field label="Email">
        <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required className="h-11" />
      </Field>
      <Field label="Password">
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11" />
      </Field>
      {error && (
        <p role="alert" className="text-sm font-medium text-crit-ink">
          {error}
        </p>
      )}
      <Button type="submit" className={cx("h-11")} disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>
      <p className="text-xs text-ink-3">New to RealPass? Your administrator sends you an invitation link to set your password.</p>
    </form>
  );
}
