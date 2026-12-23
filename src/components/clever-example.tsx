"use client";

import { FlaskConical } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { CleverCard } from "@/components/clever-card";
import { ProviderLink, type Link } from "@/components/provider-card";
import { cleverExample } from "@/lib/clever-example";
import { PERSONA } from "@/lib/school";
import { useSession } from "@/state/demo";

/** What a demo school shows in place of the real page. See src/lib/clever-example.ts. */
export function CleverExample() {
  const { schoolName } = useSession();
  const [example] = useState(() => cleverExample(schoolName, PERSONA.admin.name));
  const [status, setStatus] = useState(example.status);
  const onChange = useCallback(async () => setStatus(example.status()), [example]);
  const link = useMemo<Link>(() => ({ example: true, call: async (body) => ({ data: example.answer(body) as never }) }), [example]);
  return (
    <div className="space-y-6">
      <div role="note" className="flex items-start gap-3 rounded-xl bg-navy-900 px-4 py-3 text-sm text-white">
        <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <strong className="tracking-wide">EXAMPLE — NOT CONNECTED TO CLEVER.</strong> This is the page a real school&apos;s administrator gets. The people in it are made up, and nobody is added to this demo school. It starts over when you leave this page.
        </p>
      </div>
      <ProviderLink value={link}>
        <CleverCard status={status} onChange={onChange} />
      </ProviderLink>
    </div>
  );
}
