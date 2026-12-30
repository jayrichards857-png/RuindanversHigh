"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/state/demo";
import { FormError } from "./account";
import { LinkPage, LinkProblem, useLinkToken } from "./link-page";
import { Field, TextInput } from "./overlay";
import { Button } from "./ui";

interface Preview {
  schoolName: string;
  schoolCode: string;
  email: string;
  role: "student" | "teacher" | "monitor" | "admin";
  name: string;
  /** The school added this person already, so their name is known. */
  onRoster: boolean;
}

const ROLE_LABEL = { student: "student", teacher: "teacher", monitor: "hall monitor", admin: "administrator" } as const;

export function AcceptInvite() {
  const token = useLinkToken();
  return (
    <LinkPage token={token} feature="Invitations">
      {token ? <InviteForm token={token} /> : <Problem text="This invitation link is incomplete. Ask your administrator to send it again." />}
    </LinkPage>
  );
}

const Problem = ({ text }: { text: string }) => <LinkProblem title="Can't open this invitation" text={text} />;

function InviteForm({ token }: { token: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<Preview>("/api/invitations/preview", { token })
      .then((r) => {
        if (!live) return;
        if (r.ok) {
          setPreview(r.data);
          setName(r.data.name);
        } else setLoadError(r.data.error ?? "This invitation can't be used.");
      })
      .catch(() => live && setLoadError("Couldn't reach the HallTempo server."));
    return () => {
      live = false;
    };
  }, [token]);

  if (loadError) return <Problem text={loadError} />;
  if (!preview) return <p className="text-sm text-ink-3">Checking your invitation…</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) return setError("The two passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/invitations/accept", { token, name, password });
      if (r.ok) {
        window.location.replace("/app");
        return;
      }
      setError(r.data.error ?? "Couldn't accept the invitation.");
    } catch {
      setError("Couldn't reach the HallTempo server.");
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="grid gap-3">
      <h1 className="font-display text-xl font-bold text-ink">Join {preview.schoolName}</h1>
      <p className="text-sm text-ink-2">
        {preview.onRoster ? `Hello ${preview.name}. Your school added you` : "You've been invited"} as {preview.role === "admin" ? "an" : "a"} {ROLE_LABEL[preview.role]} ({preview.email}). Choose a password to finish setting up your account.
      </p>
      {!preview.onRoster && (
        <Field label="Your name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="h-11 w-full" autoComplete="name" />
        </Field>
      )}
      <Field label="Password" hint="At least 10 characters, with a letter and a number. A few unrelated words work well.">
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="h-11 w-full" autoComplete="new-password" />
      </Field>
      <Field label="Password again">
        <TextInput type="password" value={again} onChange={(e) => setAgain(e.target.value)} required className="h-11 w-full" autoComplete="new-password" />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Setting up…" : "Create my account"}
      </Button>
      <p className="text-xs text-ink-3">This account is for {preview.schoolName} only. If you also use HallTempo at another school, you have a separate account there.</p>
    </form>
  );
}
