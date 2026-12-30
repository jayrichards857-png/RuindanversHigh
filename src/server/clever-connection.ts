/**
 * What is special about a school's link to Clever. The rest is in connections.ts.
 *
 * Clever gives HallTempo one key for a whole district. HallTempo itself has to
 * make sure that a school only ever gets its own people: whoever connects must
 * be staff at that school in Clever, or run the district there. An
 * administrator of one HallTempo school can't choose somebody else's school.
 */
import { str } from "@/lib/commands";
import type { ConnectProblem } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { asAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import { cleverPeople, cleverSchools, cleverWho, clever, districtToken, type CleverSchool } from "./clever";
import { PLACE, connectionOf, saveConnection, type CleverSettings, type PeopleSource } from "./connection-store";
import type { Db } from "./db";
import { HttpError } from "./errors";
import type { Tokens } from "./oidc";

/** The administrator is back from Clever. Returns what went wrong, or null. */
export async function finishClever(db: Db, session: Session, tokens: Tokens, nonce: string): Promise<ConnectProblem | null> {
  const who = await cleverWho(clever()!, tokens, nonce);
  if (who.runs && !who.runs.length) return "not-staff";
  await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const old = (await connectionOf(t, "clever"))?.settings;
    // The school chosen before stays only if this person may choose it too.
    const keep = old && old.district === who.district && old.school && (!who.runs || who.runs.includes(old.school)) ? old : null;
    const settings: CleverSettings = { signIn: true, nightly: keep?.nightly ?? false, district: who.district, allowed: who.runs, school: keep?.school ?? null, schoolName: keep?.schoolName ?? "" };
    await saveConnection(t, "clever", session, { settings, refresh: null, account: who.email || "an account without an email" });
    await recordAccess(t, "connection.on", { actor: session.userName, target: PLACE.clever, detail: `By ${who.email || "an account without an email"}, ${who.runs ? "staff at a school" : "who runs the district"} in Clever` });
  });
  return null;
}

export interface CleverAbout {
  /** The Clever schools to choose from. */
  schools: CleverSchool[];
  school: string | null;
}

export const cleverSource: PeopleSource<"clever", CleverAbout> = {
  ready: (c) => c.settings.school !== null,

  choice(body, saved) {
    const school = str(body, "school", { max: 100, pattern: /^[\w-]+$/, optional: true }) ?? saved.school;
    if (school && saved.allowed && !saved.allowed.includes(school)) throw new HttpError(403, "Your Clever account isn't staff at that school. Somebody who is, or a district administrator, can connect it.");
    return { ...saved, school };
  },

  async read(_schoolId, c, choice) {
    const at = clever();
    if (!at) throw new HttpError(409, "This server has no Clever credentials any more.");
    const token = await districtToken(at, c.settings.district);
    const schools = (await cleverSchools(token, c.settings.district)).filter((s) => !c.settings.allowed || c.settings.allowed.includes(s.id));
    // Only one to choose from: that is the one.
    const school = choice.school ?? (schools.length === 1 ? schools[0].id : null);
    const found = schools.find((s) => s.id === school);
    if (school && !found) throw new HttpError(409, "Clever doesn't share that school with HallTempo any more. A district administrator can check this in Clever.");
    const roster = school ? await cleverPeople(token, c.settings.district, school) : [];
    return { roster, about: { schools, school }, settings: { ...choice, school, schoolName: found?.name ?? "" } };
  },
};
