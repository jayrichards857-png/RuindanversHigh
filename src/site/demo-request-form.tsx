"use client";

import { CircleAlert, CircleCheck, Copy } from "lucide-react";
import { useState, type FormEvent } from "react";
import { DEMO_PHONE } from "./contact";

const ROLES = ["Principal or assistant principal", "District administrator", "Dean or student services", "Teacher", "IT or technology staff", "Other"];
const SIZES = ["Under 500 students", "500 – 1,000 students", "1,000 – 2,500 students", "More than 2,500 students", "Several schools or a district"];

/**
 * Where submissions go. Set NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT at build time to an
 * endpoint that accepts a JSON POST (a CRM form handler, a serverless function…).
 * Without it, nothing is sent: the request is kept in this browser only and the
 * visitor is told so plainly.
 */
const ENDPOINT = process.env.NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT ?? "";
const STORE = "realpass-demo-requests";

interface Request {
  school: string;
  email: string;
  role: string;
  enrollment: string;
  notes: string;
}

type Result = { kind: "sent" } | { kind: "saved"; text: string } | { kind: "error"; text: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function DemoRequestForm() {
  const [r, setR] = useState<Request>({ school: "", email: "", role: "", enrollment: "", notes: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof Request, string>>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  const validate = () => {
    const e: Partial<Record<keyof Request, string>> = {};
    if (!r.school.trim()) e.school = "Enter your school or district name.";
    if (!EMAIL.test(r.email.trim())) e.email = "Enter a valid work email, like name@school.org.";
    if (!r.role) e.role = "Choose your role.";
    if (!r.enrollment) e.enrollment = "Choose approximate enrollment.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const summary = () =>
    [`School: ${r.school.trim()}`, `Work email: ${r.email.trim()}`, `Role: ${r.role}`, `Enrollment: ${r.enrollment}`, r.notes.trim() && `Notes: ${r.notes.trim()}`].filter(Boolean).join("\n");

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!validate()) {
      const first = document.querySelector<HTMLElement>("[aria-invalid='true']");
      first?.focus();
      return;
    }
    setBusy(true);
    const payload = { ...r, school: r.school.trim(), email: r.email.trim(), notes: r.notes.trim(), submittedAt: new Date().toISOString() };
    if (ENDPOINT) {
      try {
        const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        if (!res.ok) throw new Error(String(res.status));
        setResult({ kind: "sent" });
      } catch {
        setResult({ kind: "error", text: summary() });
      }
    } else {
      try {
        const prev = JSON.parse(localStorage.getItem(STORE) ?? "[]") as unknown[];
        localStorage.setItem(STORE, JSON.stringify([...prev, payload]));
      } catch {
        /* storage unavailable: the copy option below still works */
      }
      setResult({ kind: "saved", text: summary() });
    }
    setBusy(false);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (result?.kind === "sent") {
    return (
      <div role="status" className="rounded-2xl border border-good/40 bg-good-bg p-6 text-good-ink">
        <CircleCheck className="size-7" aria-hidden />
        <h2 className="mt-3 font-display text-xl font-bold">Request sent</h2>
        <p className="mt-1 text-[15px]">Thanks. Your request was received and someone will reply to {r.email.trim()}.</p>
      </div>
    );
  }

  if (result) {
    return (
      <div role="status" className="rounded-2xl border border-warn/60 bg-warn-bg p-6 text-ink">
        <CircleAlert className="size-7 text-warn-ink" aria-hidden />
        <h2 className="mt-3 font-display text-xl font-bold">{result.kind === "saved" ? "Not sent yet: this preview site has no inbox" : "We couldn't send your request"}</h2>
        <p className="mt-2 text-[15px] text-ink-2">
          {result.kind === "saved"
            ? "This website is a preview and isn't connected to a sales inbox yet, so your request was not delivered to anyone. It's saved in this browser only. You can copy the details below to send them another way."
            : "Something went wrong while sending, so your request was not delivered. Please try again later, or copy the details below."}
        </p>
        <p className="mt-2 text-[15px] font-semibold text-ink">
          To set up a demo now, call <a href={DEMO_PHONE.href} className="text-brand-700 underline hover:text-brand-800">{DEMO_PHONE.display}</a>.
        </p>
        <pre className="mt-4 whitespace-pre-wrap rounded-xl bg-white p-4 font-sans text-sm text-ink ring-1 ring-line">{result.text}</pre>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => copy(result.text)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-900 px-4 text-sm font-semibold text-white hover:bg-navy-800">
            <Copy className="size-4" aria-hidden /> {copied ? "Copied" : "Copy details"}
          </button>
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setCopied(false);
            }}
            className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold text-ink-2 ring-1 ring-line-strong hover:bg-white"
          >
            Edit request
          </button>
        </div>
      </div>
    );
  }

  const input = "mt-1.5 block h-12 w-full rounded-xl border border-line-strong bg-white px-3.5 text-base text-ink outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200 aria-[invalid=true]:border-crit";
  const err = (k: keyof Request) =>
    errors[k] ? (
      <p id={`${k}-err`} className="mt-1.5 text-sm font-medium text-crit-ink">
        {errors[k]}
      </p>
    ) : null;
  const set = (k: keyof Request) => (e: { target: { value: string } }) => setR({ ...r, [k]: e.target.value });

  return (
    <form onSubmit={submit} noValidate className="space-y-5 rounded-2xl border border-line-strong bg-white p-6 sm:p-8">
      <div>
        <label htmlFor="school" className="text-sm font-semibold text-ink">
          School or district name
        </label>
        <input id="school" name="school" autoComplete="organization" className={input} value={r.school} onChange={set("school")} aria-invalid={!!errors.school} aria-describedby={errors.school ? "school-err" : undefined} />
        {err("school")}
      </div>
      <div>
        <label htmlFor="email" className="text-sm font-semibold text-ink">
          Work email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" inputMode="email" className={input} value={r.email} onChange={set("email")} aria-invalid={!!errors.email} aria-describedby={errors.email ? "email-err" : undefined} />
        {err("email")}
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="role" className="text-sm font-semibold text-ink">
            Your role
          </label>
          <select id="role" name="role" className={input} value={r.role} onChange={set("role")} aria-invalid={!!errors.role} aria-describedby={errors.role ? "role-err" : undefined}>
            <option value="">Choose…</option>
            {ROLES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          {err("role")}
        </div>
        <div>
          <label htmlFor="enrollment" className="text-sm font-semibold text-ink">
            Approximate enrollment
          </label>
          <select id="enrollment" name="enrollment" className={input} value={r.enrollment} onChange={set("enrollment")} aria-invalid={!!errors.enrollment} aria-describedby={errors.enrollment ? "enrollment-err" : undefined}>
            <option value="">Choose…</option>
            {SIZES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          {err("enrollment")}
        </div>
      </div>
      <div>
        <label htmlFor="notes" className="text-sm font-semibold text-ink">
          Anything else? <span className="font-normal text-ink-3">(optional)</span>
        </label>
        <textarea
          id="notes"
          name="notes"
          rows={4}
          maxLength={2000}
          className="mt-1.5 block w-full rounded-xl border border-line-strong bg-white px-3.5 py-3 text-base text-ink outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
          value={r.notes}
          onChange={set("notes")}
          placeholder="How you handle passes today, number of bathrooms, timeline…"
        />
      </div>
      <p className="text-sm text-ink-3">Please don&apos;t include student names or other student information.</p>
      <button type="submit" disabled={busy} className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-600 px-5 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-60 sm:w-auto">
        {busy ? "Sending…" : "Request a demo"}
      </button>
    </form>
  );
}
