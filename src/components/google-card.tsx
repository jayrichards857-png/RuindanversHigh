"use client";

import { FolderTree, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { attempt, FormError } from "@/components/account";
import { Field, Modal, Select } from "@/components/overlay";
import { CheckAndApply, ProviderCard, type Connect, type Connected, type Status } from "@/components/provider-card";
import { people } from "@/components/roster";
import { Button } from "@/components/ui";
import type { FolderChoice } from "@/lib/providers";
import type { GooglePreview } from "@/server/connections";

const CHOICE: Record<FolderChoice, string> = { teacher: "Teachers", monitor: "Hall monitors", "9": "Students, grade 9", "10": "Students, grade 10", "11": "Students, grade 11", "12": "Students, grade 12" };

const SIGN_IN: Connect = { title: "Connect Google sign-in", description: "At Google, choose the account your school gave you.", body: { people: false } };
const WITH_PEOPLE: Connect = { title: "Connect Google with people", description: "At Google, choose a Google Workspace administrator's account and leave the box about seeing your organization's users ticked.", body: { people: true } };

export function GoogleCard({ status, onChange }: { status: Status<"google">; onChange: () => Promise<void> }) {
  const [choosing, setChoosing] = useState(false);
  const c = status.connected;
  return (
    <>
      <ProviderCard
        provider="google"
        title="Google Workspace"
        subtitle="Sign in with school Google accounts, and keep your list of people up to date."
        status={status}
        onChange={onChange}
        again={{ label: "Connect again or add a domain", connect: c?.people ? WITH_PEOPLE : SIGN_IN }}
        facts={(x) => [{ label: "Your Google Workspace", value: x.domains.join(", ") }]}
        offer={(go) => (
          <>
            <p>You go to Google, choose an account from your school, and come back. HallTempo can never change anything at Google.</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Option title="Sign-in only" text="People who are already in HallTempo can use their Google account instead of a password. Any Google account from your school can turn this on." button="Connect sign-in" onClick={() => go(SIGN_IN)} />
              <Option title="Sign-in and people" text="Also adds your teachers and students from Google, and removes them when they leave. Needs a Google Workspace administrator." button="Connect with people" primary onClick={() => go(WITH_PEOPLE)} />
            </div>
          </>
        )}
        list={(x, go) =>
          x.people ? (
            <>
              <p className="mt-1 text-[13px] text-ink-3">{x.nightly ? "Updated every night. You can also do it now." : "Only updated when you do it here."} Administrators are never added or removed this way.</p>
              <Button className="mt-3" icon={UserPlus} onClick={() => setChoosing(true)}>
                {Object.keys(x.folders).length ? "Check for changes" : "Choose who to bring in"}
              </Button>
            </>
          ) : (
            <>
              <p className="mt-1 text-[13px] text-ink-3">HallTempo can&apos;t see your list of people. A Google Workspace administrator can allow it.</p>
              <Button className="mt-3" variant="secondary" icon={UserPlus} onClick={() => go(WITH_PEOPLE)}>
                Allow the list of people
              </Button>
            </>
          )
        }
      />
      {choosing && c && <ChoosePeople connected={c} onClose={() => setChoosing(false)} onDone={onChange} />}
    </>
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

/** Two steps: what each Google folder means, then exactly what would happen. */
function ChoosePeople({ connected: c, onClose, onDone }: { connected: Connected<"google">; onClose: () => void; onDone: () => Promise<void> }) {
  const [look, setLook] = useState<GooglePreview | null>(null);
  const [choices, setChoices] = useState<Partial<Record<string, FolderChoice>>>(c.folders);
  const [inside, setInside] = useState(c.inside);
  const [step, setStep] = useState<"folders" | "check">("folders");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const preview = useCallback(async (folder: string, folders: object, next: "folders" | "check") => {
    setBusy(true);
    setError(null);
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

  if (step === "check") return <CheckAndApply provider="google" look={look} choice={{ inside, folders: choices }} nightly={c.nightly} title="Check before changing anything" left="Not in the folders you chose any more." back={{ label: "Back to folders", go: () => setStep("folders") }} onClose={onClose} onDone={onDone} />;

  const suggested = look.folders.filter((f) => f.suggestion && !choices[f.path]);
  return (
    <Modal title="Who should be in HallTempo?" description="Google sorts people into folders (organizational units). Choose what each folder is." onClose={onClose} size="lg">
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
