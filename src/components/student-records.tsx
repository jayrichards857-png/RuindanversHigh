"use client";

import { Download, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useSession } from "@/state/demo";
import { FormError, PasswordPrompt, attempt } from "./account";
import { Field, Modal, TextInput, useToast } from "./overlay";
import { Button } from "./ui";

/** Administrators of a real school: give a family their records, or erase them. */
export function StudentRecords({ id, name, onErased }: { id: string; name: string; onErased: () => void }) {
  const { hasPassword } = useSession();
  const toast = useToast();
  const [open, setOpen] = useState<"export" | "erase" | null>(null);

  const download = async (password: string): Promise<string | null> => {
    const r = await attempt<{ name: string; data: unknown }>("/api/students/export", { id, password });
    if (r.error !== undefined) return r.error;
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.data.data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `halltempo-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(`Downloaded the records of ${name}.`);
    setOpen(null);
    return null;
  };

  return (
    <>
      <p className="text-[13px] text-ink-2">For when a family asks to see what the school holds, or asks for it to be erased.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={Download} onClick={() => setOpen("export")}>
          Download records
        </Button>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setOpen("erase")}>
          Erase student
        </Button>
      </div>
      {open === "export" && (
        <PasswordPrompt
          title={`Download everything about ${name}?`}
          description="One file with passes, accommodations, alerts and history. Store and send it as carefully as any student record."
          action="Download"
          hasPassword={hasPassword}
          onClose={() => setOpen(null)}
          run={download}
        />
      )}
      {open === "erase" && <EraseStudent id={id} name={name} hasPassword={hasPassword} onClose={() => setOpen(null)} onErased={onErased} />}
    </>
  );
}

function EraseStudent({ id, name, hasPassword, onClose, onErased }: { id: string; name: string; hasPassword: boolean; onClose: () => void; onErased: () => void }) {
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt<{ passes: number }>("/api/students/erase", { id, confirmName: typed, password });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    toast(`${name} and ${r.data.passes} passes were erased.`);
    onErased();
  };
  return (
    <Modal title={`Erase ${name}?`} onClose={onClose} role="alertdialog" size="sm">
      <form onSubmit={submit} className="grid gap-3">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
          <li>Their account, passes, accommodations, alerts and staff chat messages that name them are deleted. This can&apos;t be undone.</li>
          <li>Change history can&apos;t be edited by anyone, so entries that mention them stay until your school&apos;s history retention ends.</li>
          <li>Backups made before now still hold them until those backups are removed.</li>
        </ul>
        <Field label={`Type ${name} to confirm`}>
          <TextInput required value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="h-11" />
        </Field>
        {hasPassword && (
          <Field label="Your own password">
            <TextInput type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="h-11" />
          </Field>
        )}
        <FormError>{error}</FormError>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={busy || typed.trim().toLowerCase() !== name.toLowerCase()}>
            {busy ? "Erasing…" : "Erase for good"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
