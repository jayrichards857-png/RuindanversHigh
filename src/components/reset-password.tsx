"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/state/demo";
import { attempt, FormError } from "./account";
import { LinkPage, LinkProblem, useLinkToken } from "./link-page";
import { Field, TextInput } from "./overlay";
import { Button } from "./ui";

/** Opened from a one-time reset link: choose a new password, then sign in with it. */
export function ResetPassword() {
  const token = useLinkToken();
  return (
    <LinkPage token={token} feature="Password reset links">
      {token ? <Form token={token} /> : <LinkProblem title="Can't use this link" text="This link is incomplete. Copy the whole link, or ask for a new one." />}
    </LinkPage>
  );
}

function Form({ token }: { token: string }) {
  const [who, setWho] = useState<{ name: string; email: string; schoolName: string; schoolCode: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    api<NonNullable<typeof who>>("/api/auth/reset-preview", { token })
      .then((r) => {
        if (!live) return;
        if (r.ok) setWho(r.data);
        else setProblem(r.data.error ?? "This link can't be used.");
      })
      .catch(() => live && setProblem("Couldn't reach the HallTempo server. Try the link again in a moment."));
    return () => {
      live = false;
    };
  }, [token]);

  if (problem) return <LinkProblem title="Can't use this link" text={problem} />;
  if (!who) return <p className="text-sm text-ink-3">Checking your link…</p>;
  if (done)
    return (
      <>
        <h1 className="font-display text-xl font-bold text-ink">Password saved</h1>
        <p className="mt-2 text-sm text-ink-2">You&apos;re signed out everywhere. Sign in with your new password to continue.</p>
        <a href={`/app?school=${encodeURIComponent(who.schoolCode)}`} className="mt-4 inline-flex h-11 items-center rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700">
          Go to sign in
        </a>
      </>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) return setError("The two passwords don't match.");
    setBusy(true);
    const r = await attempt("/api/auth/reset", { token, password });
    setBusy(false);
    if (r.error) return setError(r.error);
    setDone(true);
  };
  return (
    <form onSubmit={submit} className="grid gap-3">
      <h1 className="font-display text-xl font-bold text-ink">Choose a new password</h1>
      <p className="text-sm text-ink-2">
        For {who.name} ({who.email}) at {who.schoolName}.
      </p>
      <input type="hidden" name="username" autoComplete="username" value={who.email} readOnly />
      <Field label="New password" hint="At least 10 characters, with a letter and a number. A few unrelated words work well.">
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" className="h-11" />
      </Field>
      <Field label="New password again">
        <TextInput type="password" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" className="h-11" />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Saving…" : "Save new password"}
      </Button>
    </form>
  );
}
