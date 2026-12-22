/** What is special about a school's link to Google Workspace. The rest is in connections.ts. */
import { bool, isObj, ValidationError } from "@/lib/commands";
import { FOLDER_CHOICES, suggestChoice, type ConnectProblem, type FolderChoice } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { asAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import { NEW, PLACE, connectionOf, saveConnection, type GoogleSettings, type PeopleSource } from "./connection-store";
import type { Db } from "./db";
import { HttpError } from "./errors";
import { PEOPLE_SCOPE, asRoster, foldersOf, google, googlePeople, revokeGoogle } from "./google";
import { log } from "./log";
import { ConnectionLost, readIdToken, type Tokens } from "./oidc";
import { decryptSecret, encryptSecret } from "./secrets";

const secretOf = (schoolId: string) => `${schoolId}:google`;

/** Where to send the administrator. `people`: ask for the list of people too, not only sign-in. */
export function googleConnectParams(body: Record<string, unknown>): { people: boolean; params: Record<string, string> } {
  const people = bool(body, "people") ?? false;
  return {
    people,
    // "consent" makes Google show what is allowed every time, and is what gives lasting access.
    params: people ? { scope: `openid email profile ${PEOPLE_SCOPE}`, access_type: "offline", prompt: "consent select_account" } : { scope: "openid email profile", prompt: "select_account" },
  };
}

/** The administrator is back from Google. Returns what went wrong, or null. */
export async function finishGoogle(db: Db, session: Session, tokens: Tokens, nonce: string, people: boolean): Promise<ConnectProblem | null> {
  const at = google()!;
  const giveBack = async (p: ConnectProblem) => {
    if (tokens.refresh_token) await revokeGoogle(tokens.refresh_token); // keep nothing we don't use
    return p;
  };
  const who = await readIdToken(at, tokens.id_token, nonce);
  const domain = typeof who.hd === "string" ? who.hd.toLowerCase() : "";
  if (!domain) return giveBack("personal");
  if (people) {
    if (!(tokens.scope ?? "").split(" ").includes(PEOPLE_SCOPE)) return giveBack("not-allowed");
    if (!tokens.refresh_token || !tokens.access_token) return giveBack("no-access");
    try {
      await googlePeople(at, { access: tokens.access_token }, "/", 1);
    } catch (e) {
      if (e instanceof ConnectionLost) return giveBack("not-admin");
      throw e;
    }
  }
  await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const old = await connectionOf(t, "google");
    const settings: GoogleSettings = { ...(old?.settings ?? NEW.google), signIn: true, domains: [...new Set([...(old?.settings.domains ?? []), domain])] };
    await saveConnection(t, "google", session, {
      settings,
      refresh: people ? encryptSecret(tokens.refresh_token!, secretOf(session.schoolId)) : (old?.refresh_token ?? null),
      account: people || !old?.refresh_token ? String(who.email ?? "") : old.account,
    });
    await recordAccess(t, "connection.on", { actor: session.userName, target: PLACE.google, detail: `${settings.domains.join(", ")}. ${people ? `May see the list of people, allowed by ${String(who.email ?? "")}` : "Sign-in only"}` });
  });
  return null;
}

/** Gives the permission back at Google. False: Google didn't confirm. */
export async function takeBackGoogle(schoolId: string, refresh: string): Promise<boolean> {
  try {
    return await revokeGoogle(decryptSecret(refresh, secretOf(schoolId)));
  } catch {
    return false; // an older key: the token can't be read any more, so it can't be used either
  }
}

export interface GoogleAbout {
  folders: { path: string; people: number; suggestion: FolderChoice | null }[];
  inside: string;
  choices: GoogleSettings["folders"];
}

export const googleSource: PeopleSource<"google", GoogleAbout> = {
  ready: (c) => c.refresh_token !== null,

  choice(body, saved) {
    const path = (v: unknown): v is string => typeof v === "string" && v.startsWith("/") && v.length <= 500;
    const inside = body.inside === undefined ? saved.inside : body.inside;
    if (!path(inside)) throw new ValidationError("Choose a folder from the list.");
    if (body.folders === undefined) return { ...saved, inside };
    if (!isObj(body.folders)) throw new ValidationError("folders must be an object");
    const list = Object.entries(body.folders);
    if (list.length > 1000 || !list.every(([k, x]) => path(k) && FOLDER_CHOICES.includes(x as FolderChoice))) throw new ValidationError("Choose what to do with each folder from the list.");
    return { ...saved, inside, folders: Object.fromEntries(list) as GoogleSettings["folders"] };
  },

  async read(schoolId, c, choice) {
    const at = google();
    if (!at || !c.refresh_token) throw new HttpError(409, "Connect Google with access to your list of people first.");
    const people = await googlePeople(at, { refresh: decryptSecret(c.refresh_token, secretOf(schoolId)) }, choice.inside);
    const roster = asRoster(people, choice.folders);
    // Addresses in the school's own Google Workspace: people from there may sign in.
    const folders = foldersOf(people).map((f) => ({ ...f, suggestion: suggestChoice(f.path) }));
    const fresh = Object.keys(choice.folders).length ? folders.filter((f) => f.suggestion && !Object.hasOwn(choice.folders, f.path)).length : 0;
    if (fresh) log.info("a school has new Google folders nobody chose for", { school: schoolId, folders: fresh });
    const domains = [...new Set([...choice.domains, ...roster.map((p) => p.email.split("@")[1])])].slice(0, 50);
    return { roster, about: { folders, inside: choice.inside, choices: choice.folders }, settings: { ...choice, domains } };
  },
};
