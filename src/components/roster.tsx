"use client";

import { ChevronRight, CircleAlert, Download, FileSpreadsheet, Mail, UserCheck, UserPlus } from "lucide-react";
import { useState, type ChangeEvent } from "react";
import { attempt, FormError } from "@/components/account";
import { Modal } from "@/components/overlay";
import { Button, Segmented } from "@/components/ui";
import { downloadCsv, toCsv } from "@/lib/csv";
import { EXAMPLE, FileProblem, readPeople, type FilePerson, type FileResult } from "@/lib/roster-file";
import type { PlanLine, RosterPlan } from "@/server/roster";

type Who = FilePerson["role"];
const MANY: Record<Who, string> = { student: "Students", teacher: "Teachers", monitor: "Hall monitors" };
export const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

/** Old files from Excel are often not UTF-8. Reading them wrongly would spoil every José and Zoë. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** A list that stays closed unless it needs a look. */
export function PlanList({ title, text, lines, open = false, warn = false }: { title: string; text: string; lines: { name: string; text: string; line?: number }[]; open?: boolean; warn?: boolean }) {
  const [all, setAll] = useState(false);
  if (!lines.length) return null;
  const shown = all ? lines : lines.slice(0, 50);
  return (
    <details open={open} className="group rounded-xl border border-line">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-ink-3 transition-transform group-open:rotate-90" aria-hidden />
        {warn && <CircleAlert className="size-4 shrink-0 text-warn-ink" aria-hidden />}
        {title} <span className="tabular font-normal text-ink-3">({lines.length.toLocaleString("en-US")})</span>
      </summary>
      <div className="border-t border-line px-4 py-2">
        <p className="py-1 text-[13px] text-ink-3">{text}</p>
        <ul className="scroll-thin max-h-60 divide-y divide-line overflow-y-auto text-sm">
          {shown.map((l, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
              <span className="font-medium text-ink">{l.name}</span>
              <span className="min-w-0 flex-1 text-[13px] text-ink-2">{l.text}</span>
              {l.line && <span className="tabular text-xs text-ink-3">line {l.line}</span>}
            </li>
          ))}
        </ul>
        {shown.length < lines.length && (
          <Button variant="ghost" size="sm" className="my-1" onClick={() => setAll(true)}>
            Show all {lines.length.toLocaleString("en-US")}
          </Button>
        )}
      </div>
    </details>
  );
}

/** Many people at once from a spreadsheet: choose the file, look at what would happen, then do it. */
export function AddPeople({ onClose, onDone, onLinks }: { onClose: () => void; onDone: () => void; onLinks: () => void }) {
  const [who, setWho] = useState<Who>("teacher");
  const [file, setFile] = useState<{ name: string; read: FileResult; plan: RosterPlan } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<RosterPlan | null>(null);

  const preview = async (name: string, read: FileResult) => {
    const r = await attempt<{ plan: RosterPlan }>("/api/roster", { action: "preview", people: read.people });
    if (r.error !== undefined) return setError(r.error);
    setFile({ name, read, plan: r.data.plan });
  };

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // so the same file can be chosen again after fixing it
    if (!f) return;
    setError(null);
    setBusy(true);
    try {
      if (f.size > 5 * 1024 * 1024) throw new FileProblem("This file is too large. A list of people is normally well under 1 MB.");
      const read = readPeople(await readText(f), who);
      if (read.people.length) await preview(f.name, read);
      else setFile({ name: f.name, read, plan: { add: [], change: [], leave: [], problems: [], notes: [], same: 0 } });
    } catch (x) {
      setError(x instanceof FileProblem ? x.message : "This file could not be read. Save it as CSV and try again.");
    }
    setBusy(false);
  };

  const apply = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const r = await attempt<{ plan: RosterPlan }>("/api/roster", { action: "apply", people: file.read.people, expect: { add: file.plan.add.length, change: file.plan.change.length } });
    if (r.error !== undefined) {
      setError(r.error);
      await preview(file.name, file.read);
    } else {
      setDone(r.data.plan);
      onDone();
    }
    setBusy(false);
  };

  if (done)
    return (
      <Modal title="Done" onClose={onClose}>
        <p className="flex items-start gap-3 text-sm text-ink">
          <UserCheck className="mt-0.5 size-5 shrink-0 text-good-ink" aria-hidden />
          <span>
            {people(done.add.length)} added{done.change.length > 0 && `, ${people(done.change.length)} updated`}. {done.add.length > 0 && "They are on your lists now, but they can't sign in until you send them a link to set up their account."}
          </span>
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {done.add.length ? "Do that later" : "Close"}
          </Button>
          {done.add.length > 0 && (
            <Button icon={Mail} onClick={onLinks}>
              Send sign-in links
            </Button>
          )}
        </div>
      </Modal>
    );

  if (file) {
    const { plan, read } = file;
    const wrong = [...plan.problems, ...read.skipped.map((s) => ({ name: "", ...s }))].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    const changes = plan.add.length + plan.change.length;
    return (
      <Modal title="Check before adding" description={`${file.name}. Nothing has been changed yet.`} onClose={onClose} size="lg">
        <p className="text-sm text-ink" data-testid="roster-summary">
          <strong>{people(plan.add.length)}</strong> will be added{plan.change.length > 0 && <>, <strong>{people(plan.change.length)}</strong> updated</>}
          {plan.same > 0 && `, ${people(plan.same)} already up to date`}
          {wrong.length > 0 && <>, <strong>{people(wrong.length)}</strong> left out</>}.
        </p>
        <p className="mt-1 text-[13px] text-ink-3">Columns used: {read.columns.map((c) => (c.field.toLowerCase() === c.header.toLowerCase() ? c.field : `${c.header} → ${c.field}`)).join(", ")}</p>
        <div className="mt-4 grid gap-2">
          <PlanList title="Left out" text="Fix these lines in your file and choose it again. Everyone else can be added now." lines={wrong} open warn />
          <PlanList title="Needs a look" text="These people are added, but something about them is not complete." lines={plan.notes} warn />
          <PlanList title="Will be added" text="New to this school." lines={plan.add} />
          <PlanList title="Will be updated" text="Already at this school. Only what is written here changes." lines={plan.change} />
        </div>
        <p className="mt-4 text-[13px] text-ink-3">Nobody is removed by a file. People who are not in it stay as they are.</p>
        <FormError>{error}</FormError>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setFile(null)} disabled={busy}>
            Choose another file
          </Button>
          <Button icon={UserPlus} disabled={busy || !changes} onClick={() => void apply()}>
            {busy ? "Working…" : !changes ? "Nothing to change" : plan.add.length ? `Add ${people(plan.add.length)}` : `Update ${people(plan.change.length)}`}
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Add many people" description="From a spreadsheet, for example one your student information system makes." onClose={onClose}>
      <ol className="space-y-5 text-sm">
        <li>
          <p className="mb-2 font-semibold text-ink">1. Who is in the file?</p>
          <Segmented label="Who is in the file" value={who} onChange={setWho} options={(["teacher", "student", "monitor"] as Who[]).map((v) => ({ value: v, label: MANY[v] }))} />
          <p className="mt-2 text-[13px] text-ink-3">{who === "student" ? "Add teachers first, so each student can be linked to their homeroom teacher. Homeroom is optional." : "A file can also mix roles if it has a “Role” column."}</p>
        </li>
        <li>
          <p className="mb-2 font-semibold text-ink">2. Check its columns</p>
          <p className="text-ink-2">
            The first line names the columns: {EXAMPLE[who][0].join(", ")}. Other common names work too.{" "}
            <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => downloadCsv(`halltempo-example-${who}s.csv`, toCsv(EXAMPLE[who][0], EXAMPLE[who].slice(1)))}>
              Download an example
            </button>
          </p>
        </li>
        <li>
          <p className="mb-2 font-semibold text-ink">3. Choose the file</p>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-line-strong p-4 focus-within:ring-2 focus-within:ring-brand-500/40 hover:border-brand-300">
            <FileSpreadsheet className="size-6 shrink-0 text-brand-600" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-ink">{busy ? "Reading…" : "Choose a CSV file"}</span>
              <span className="block text-[13px] text-ink-3">In Excel or Google Sheets: File, then Save as or Download, then CSV. You see what would happen before anything changes.</span>
            </span>
            <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={(e) => void choose(e)} disabled={busy} />
          </label>
        </li>
      </ol>
      <div className="mt-3">
        <FormError>{error}</FormError>
      </div>
    </Modal>
  );
}

const AT_ONCE = 50;
type LinkRow = { name: string; email: string; role: PlanLine["role"] | "admin"; url: string };

/** Sends set-up links in small groups, so that a large school sees progress and nothing times out. */
export function SendLinks({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [state, setState] = useState<{ at: number; emailed: number; links: LinkRow[]; days: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setError(null);
    const total = { at: state?.at ?? 0, emailed: state?.emailed ?? 0, links: state?.links ?? [], days: 14 };
    setState({ ...total });
    while (total.at < ids.length) {
      const r = await attempt<{ emailed: number; links: LinkRow[]; days: number }>("/api/members/links", { ids: ids.slice(total.at, total.at + AT_ONCE) });
      if (r.error !== undefined) return setError(r.error);
      total.at += AT_ONCE;
      total.emailed += r.data.emailed;
      total.links = [...total.links, ...r.data.links.map((l) => ({ ...l, url: window.location.origin + l.url }))];
      total.days = r.data.days;
      setState({ ...total });
    }
    setFinished(true);
    onDone();
  };

  if (!state)
    return (
      <Modal title={ids.length === 1 ? "Send a sign-in link?" : `Send sign-in links to ${people(ids.length)}?`} onClose={onClose}>
        <p className="text-sm text-ink-2">Each person gets their own link to choose a password. It works once, for 14 days. A link you sent them before stops working.</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Not now
          </Button>
          <Button icon={Mail} onClick={() => void run()}>
            Make the {ids.length === 1 ? "link" : "links"}
          </Button>
        </div>
      </Modal>
    );
  const count = Math.min(state.at, ids.length);
  return (
    <Modal title={finished ? "Sign-in links are ready" : "Making sign-in links"} onClose={onClose}>
      {!finished && (
        <p role="status" className="text-sm text-ink-2">
          {count.toLocaleString("en-US")} of {ids.length.toLocaleString("en-US")} done. Keep this window open.
        </p>
      )}
      <FormError>{error}</FormError>
      {error && (
        <Button className="mt-3" onClick={() => void run()}>
          Continue
        </Button>
      )}
      {(finished || error) && (
        <div className="space-y-3 text-sm text-ink-2">
          {state.emailed > 0 && <p>{people(state.emailed)} got their link by email.</p>}
          {state.links.length > 0 && (
            <>
              <p>
                {state.emailed > 0 ? `${people(state.links.length)} could not be emailed.` : "This server isn't set up to send email."} Download the list and give each person their own link, in person or by school email.
              </p>
              <Button
                variant="secondary"
                icon={Download}
                onClick={() =>
                  downloadCsv(
                    "halltempo-sign-in-links.csv",
                    toCsv(
                      ["Name", "Email", "Link"],
                      state.links.map((l) => [l.name, l.email, l.url]),
                    ),
                  )
                }
              >
                Download {state.links.length === 1 ? "the link" : `${state.links.length.toLocaleString("en-US")} links`}
              </Button>
              <p className="rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-ink">Whoever opens a link first gets into that account. Don&apos;t post the list anywhere, and delete it when everyone has their link. It is not shown again.</p>
            </>
          )}
        </div>
      )}
      {finished && (
        <div className="mt-6 flex justify-end">
          <Button variant={state.links.length ? "secondary" : "primary"} onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </Modal>
  );
}
