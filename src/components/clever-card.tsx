"use client";

import { UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FormError } from "@/components/account";
import { Field, Modal, Select } from "@/components/overlay";
import { CheckAndApply, ExampleNote, ProviderCard, useProviderLink, type Connect, type Connected, type Status } from "@/components/provider-card";
import { Button } from "@/components/ui";
import type { CleverPreview } from "@/server/connections";

const CONNECT: Connect = { title: "Connect Clever", description: "Log in to Clever with your own account. Clever has to list you as staff at this school, or as an administrator of the district." };

export function CleverCard({ status, onChange }: { status: Status<"clever">; onChange: () => Promise<void> }) {
  const [choosing, setChoosing] = useState(false);
  const c = status.connected;
  return (
    <>
      <ProviderCard
        provider="clever"
        title="Clever"
        subtitle="Log in through Clever, and keep teachers, students and homerooms up to date."
        status={status}
        onChange={onChange}
        again={{ label: "Connect again", connect: CONNECT }}
        facts={(x) => [{ label: "Your school in Clever", value: x.schoolName || "Not chosen yet" }]}
        offer={(go) => (
          <>
            <p>For districts that use Clever. HallTempo can never change anything there.</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Your district adds HallTempo in Clever and shares your school with it. A district administrator does this once.</li>
              <li>You connect it here with your own Clever account.</li>
              <li>You see exactly who would be added before anything happens.</li>
            </ol>
            <Button onClick={() => go(CONNECT)}>Connect Clever</Button>
          </>
        )}
        list={(x) => (
          <>
            <p className="mt-1 text-[13px] text-ink-3">{x.nightly ? "Updated every night. You can also do it now." : x.people ? "Only updated when you do it here." : "Nobody has been brought in yet."} Administrators are never added or removed this way.</p>
            <Button className="mt-3" icon={UserPlus} onClick={() => setChoosing(true)}>
              {x.people ? "Check for changes" : "See who would be brought in"}
            </Button>
          </>
        )}
      />
      {choosing && c && <ChooseSchool connected={c} onClose={() => setChoosing(false)} onDone={onChange} />}
    </>
  );
}

/** Which Clever school is this one? Skipped if there is only one, or it was chosen before. Then what would happen. */
function ChooseSchool({ connected: c, onClose, onDone }: { connected: Connected<"clever">; onClose: () => void; onDone: () => Promise<void> }) {
  const { call } = useProviderLink();
  const [look, setLook] = useState<CleverPreview | null>(null);
  const [school, setSchool] = useState("");
  const [step, setStep] = useState<"school" | "check">("school");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const preview = useCallback(async (id?: string) => {
    setBusy(true);
    setError(null);
    const r = await call<CleverPreview>({ action: "preview", provider: "clever", ...(id ? { school: id } : {}) });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    setLook(r.data);
    setSchool(r.data.school ?? "");
    setStep(r.data.school ? "check" : "school");
  }, [call]);
  useEffect(() => {
    void Promise.resolve().then(() => preview());
  }, [preview]);

  if (!look)
    return (
      <Modal title="People from Clever" onClose={onClose}>
        {error ? <FormError>{error}</FormError> : <p role="status" className="text-sm text-ink-2">Asking Clever for your list of people. For a large school this can take half a minute.</p>}
      </Modal>
    );
  const chosen = look.schools.find((s) => s.id === look.school);
  if (step === "check")
    return (
      <CheckAndApply
        provider="clever"
        look={look}
        choice={{ school: look.school }}
        nightly={c.nightly}
        title={`People at ${chosen?.name ?? "your school"}`}
        left="Not on your school's list in Clever any more."
        back={look.schools.length > 1 ? { label: "Choose another school", go: () => setStep("school") } : undefined}
        onClose={onClose}
        onDone={onDone}
      />
    );
  return (
    <Modal title="Which school is this?" description="Clever shares more than one school with you. Choose the one this HallTempo school belongs to." onClose={onClose}>
      <ExampleNote />
      {look.schools.length ? (
        <Field label="School in Clever">
          <Select value={school} disabled={busy} onChange={(e) => setSchool(e.target.value)} className="h-11 w-full">
            <option value="">Choose a school</option>
            {look.schools.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <p className="text-sm text-ink">Clever doesn&apos;t share your school with HallTempo yet. A district administrator can do that in Clever, in the settings of the HallTempo app.</p>
      )}
      <FormError>{error}</FormError>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || !school} onClick={() => void preview(school)}>
          {busy ? "Asking Clever…" : "See what would change"}
        </Button>
      </div>
    </Modal>
  );
}
