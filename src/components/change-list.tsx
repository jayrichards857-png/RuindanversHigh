import type { HistoryEntry } from "@/lib/settings-history";

/** The before and after of a change, exactly as the change history will record it. For confirmation dialogs. */
export function ChangeList({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 1) {
    return (
      <>
        <p>
          <span className="font-semibold text-ink">Before:</span> {entries[0].prev}
        </p>
        <p className="mt-1">
          <span className="font-semibold text-ink">After:</span> {entries[0].next}
        </p>
      </>
    );
  }
  return (
    <ul className="list-disc space-y-1 pl-5">
      {entries.map((e) => (
        <li key={e.target}>
          <span className="font-semibold text-ink">{e.target}:</span> {e.prev} → {e.next}
        </li>
      ))}
    </ul>
  );
}
