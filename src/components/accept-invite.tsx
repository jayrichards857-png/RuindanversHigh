"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { siteHref } from "@/site/links";
import { api } from "@/state/demo";
import { BrandMark } from "./brand";
import { Field, TextInput } from "./overlay";
import { Button } from "./ui";

const STATIC = process.env.REALPASS_LINKS === "static";
const noopSubscribe = () => () => {};

interface Preview {
  schoolName: string;
  schoolCode: string;
  email: string;
  role: "student" | "teacher" | "admin";
  name: string;
}

const ROLE_LABEL = { student: "student", teacher: "teacher", admin: "administrator" } as const;

/** Reads the one-time token from the link's #fragment (never sent in server logs). */
const readToken = () => new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") ?? "";

export function AcceptInvite() {
  const token = useSyncExternalStore(noopSubscribe, readToken, () => null);
  return (
    <div className="grid min-h-screen place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="font-display text-lg font-bold text-navy-900">RealPass</span>
        </div>
        {token === null ? <p className="text-sm text-ink-3">Loading…</p> : STATIC ? <NeedsServer /> : token ? <InviteForm token={token} /> : <Problem text="This invitation link is incomplete. Ask your administrator to send it again." />}
      </div>
    </div>
  );
}

function NeedsServer() {
  return <Problem text="Invitations need a RealPass server. This is the offline preview, which only includes the demo schools." />;
}

function Problem({ text }: { text: string }) {
  return (
    <>
      <h1 className="font-display text-xl font-bold text-ink">Can&apos;t open this invitation</h1>
      <p className="mt-2 text-sm text-ink-2">{text}</p>
      <a href={siteHref("/")} className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
        Go to the RealPass website
      </a>
    </>
  );
}

function InviteForm({ token }: { token: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The server doesn't tell us whether this email already has an account, so the person does.
  const [existing, setExisting] = useState(false);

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
      .catch(() => live && setLoadError("Couldn't reach the RealPass server."));
    return () => {
      live = false;
    };
  }, [token]);

  if (loadError) return <Problem text={loadError} />;
  if (!preview) return <p className="text-sm text-ink-3">Checking your invitation…</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!existing && password !== again) return setError("The two passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/invitations/accept", { token, name, password });
      if (r.ok) {
        window.location.replace("/app");
        return;
      }
      if (r.status === 401) setExisting(true);
      setError(r.data.error ?? "Couldn't accept the invitation.");
    } catch {
      setError("Couldn't reach the RealPass server.");
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="grid gap-3">
      <h1 className="font-display text-xl font-bold text-ink">Join {preview.schoolName}</h1>
      <p className="text-sm text-ink-2">
        You&apos;ve been invited as {preview.role === "admin" ? "an" : "a"} {ROLE_LABEL[preview.role]} ({preview.email}).{" "}
        {existing ? "Enter the password of your RealPass account to add this school." : "Choose a password to finish setting up your account."}
      </p>
      {!existing && (
        <Field label="Your name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className="h-11 w-full" autoComplete="name" />
        </Field>
      )}
      <Field label="Password" hint={existing ? undefined : "At least 10 characters, with a letter and a number."}>
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="h-11 w-full" autoComplete={existing ? "current-password" : "new-password"} />
      </Field>
      {!existing && (
        <Field label="Password again">
          <TextInput type="password" value={again} onChange={(e) => setAgain(e.target.value)} required className="h-11 w-full" autoComplete="new-password" />
        </Field>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-crit-ink">
          {error}
        </p>
      )}
      <Button type="submit" className="h-11" disabled={busy}>
        {busy ? "Setting up…" : existing ? "Add this school" : "Create my account"}
      </Button>
      <button
        type="button"
        className="text-sm font-semibold text-brand-700 hover:underline"
        onClick={() => {
          setExisting(!existing);
          setError(null);
        }}
      >
        {existing ? "I don't have a RealPass account yet" : "I already have a RealPass account at another school"}
      </button>
    </form>
  );
}
