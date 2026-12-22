/**
 * Takes students off their bathroom passes, a day after each pass ends (see
 * lib/bathroom-privacy.ts). What stays says which bathroom, when and for how
 * long, and nothing about who. It can't be undone.
 */
import { KEPT_AFTER_MS } from "@/lib/bathroom-privacy";
import { inSchool, lockSchool, type Db, type Tx } from "./db";

/** Only these stay. The same list as nameless() in lib/bathroom-privacy.ts. */
const KEEP = ["id", "teacherId", "destinationId", "status", "requestedAt", "decidedAt", "decidedBy", "startedAt", "endedAt", "endedBy", "returnVerified", "limitMin"];

const WHICH = `p.school_id = $1 AND p.student_id IS NOT NULL AND p.status NOT IN ('active', 'pending')
  AND p.destination_id IN (SELECT id FROM destinations WHERE school_id = $1 AND kind = 'bathroom')
  AND coalesce(p.data_json ->> 'endedAt', p.data_json ->> 'decidedAt', p.requested_at::text)::numeric < $2`;

/**
 * Lock the school first. `fromBefore` also does the passes from before this
 * rule existed: only when the person who runs the server asks for it.
 */
export async function forgetBathroomVisits(t: Tx, schoolNow: number, fromBefore = false): Promise<number> {
  const which = `${WHICH}${fromBefore ? "" : " AND NOT p.from_before"}`;
  const ids = (
    await t.all<{ id: string }>(
      `UPDATE passes p SET student_id = NULL,
          data_json = (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(p.data_json) e WHERE e.key = ANY($3)) || '{"studentId": "", "reason": ""}'::jsonb
        WHERE ${which} RETURNING p.id`,
      [t.schoolId, schoolNow - KEPT_AFTER_MS, KEEP],
    )
  ).map((r) => r.id);
  if (!ids.length) return 0;
  // These say it in words: "Maya's pass to ... was approved".
  await t.run("DELETE FROM activity_events WHERE school_id = $1 AND data_json ->> 'passId' = ANY($2)", [t.schoolId, ids]);
  await t.run("DELETE FROM alerts WHERE school_id = $1 AND data_json ->> 'passId' = ANY($2)", [t.schoolId, ids]);
  return ids.length;
}

/** The older passes, for the server command. Without `go` it only counts. */
export async function eraseOldBathroomVisits(db: Db, schoolId: string, go: boolean): Promise<number> {
  return inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const now = Date.now() + ((await t.one<{ o: number }>("SELECT (meta_json ->> 'clockOffset')::numeric::float8 AS o FROM school_runtime WHERE school_id = $1", [schoolId]))?.o ?? 0);
    if (!go) return (await t.one<{ n: number }>(`SELECT count(*)::int AS n FROM passes p WHERE ${WHICH}`, [schoolId, now - KEPT_AFTER_MS]))!.n;
    const n = await forgetBathroomVisits(t, now, true);
    if (n) await t.run("UPDATE school_runtime SET rev = rev + 1 WHERE school_id = $1", [schoolId]);
    return n;
  });
}
