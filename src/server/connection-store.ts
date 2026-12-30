/**
 * What is saved about a school's link to Google Workspace or Clever. Used by
 * google-connection.ts and clever-connection.ts (what is special about each)
 * and connections.ts (everything they have in common).
 */
import type { FolderChoice, Provider } from "@/lib/providers";
import type { Session } from "./auth";
import { toJson, type Tx } from "./db";
import type { RosterPerson } from "./roster";

interface Common {
  /** The button on the school's sign-in page. */
  signIn: boolean;
  nightly: boolean;
}
export interface GoogleSettings extends Common {
  /** Proved by signing in with an account from there, never typed in. */
  domains: string[];
  /** Only look in this folder of the Google Workspace: a district often shares one. */
  inside: string;
  folders: Record<string, FolderChoice>;
}
export interface CleverSettings extends Common {
  district: string;
  /** Clever schools that the person who connected works at. null: they run the district. */
  allowed: string[] | null;
  /** The Clever school that is this HallTempo school. Always one of `allowed`. */
  school: string | null;
  schoolName: string;
}
export interface SettingsOf {
  google: GoogleSettings;
  clever: CleverSettings;
}
export const NEW: SettingsOf = {
  google: { signIn: true, nightly: false, domains: [], inside: "/", folders: {} },
  clever: { signIn: true, nightly: false, district: "", allowed: [], school: null, schoolName: "" },
};
/** How the history and the screens call it. */
export const PLACE: Record<Provider, string> = { google: "Google Workspace", clever: "Clever" };

export interface Connection<P extends Provider = Provider> {
  settings: SettingsOf[P];
  /** Google only, encrypted. Clever's key is asked for each time. */
  refresh_token: string | null;
  account: string;
  connected_by: string;
  connected_at: number;
  problem: string | null;
}

export async function connectionOf<P extends Provider>(t: Tx, p: P): Promise<Connection<P> | null> {
  const row = await t.one<Omit<Connection<P>, "settings"> & { settings_json: Partial<SettingsOf[P]> }>("SELECT settings_json, refresh_token, account, connected_by, connected_at, problem FROM connections WHERE school_id = $1 AND provider = $2", [t.schoolId, p]);
  if (!row) return null;
  const { settings_json, ...rest } = row;
  return { ...rest, settings: { ...NEW[p], ...settings_json } };
}

export const saveSettings = <P extends Provider>(t: Tx, p: P, settings: SettingsOf[P]) => t.run("UPDATE connections SET settings_json = $3 WHERE school_id = $1 AND provider = $2", [t.schoolId, p, toJson(settings)]);
/** In plain words, for the next administrator who looks. null = all is well again. */
export const setProblem = (t: Tx, p: Provider, text: string | null) => t.run("UPDATE connections SET problem = $3 WHERE school_id = $1 AND provider = $2", [t.schoolId, p, text]);

export const saveConnection = <P extends Provider>(t: Tx, p: P, session: Session, c: { settings: SettingsOf[P]; refresh: string | null; account: string }) =>
  t.run(
    `INSERT INTO connections (school_id, provider, settings_json, refresh_token, account, connected_by, connected_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (school_id, provider) DO UPDATE SET settings_json = excluded.settings_json, refresh_token = excluded.refresh_token, account = excluded.account, connected_by = excluded.connected_by, connected_at = excluded.connected_at, problem = NULL`,
    [t.schoolId, p, toJson(c.settings), c.refresh, c.account, session.userName, Date.now()],
  );

/** What each provider has to be able to do. `About` is what its own window shows. */
export interface PeopleSource<P extends Provider, About extends object> {
  /** HallTempo may see the list of people, and knows who to take from it. */
  ready(c: Connection<P>): boolean;
  /** What the administrator chose in the browser, checked. */
  choice(body: Record<string, unknown>, saved: SettingsOf[P]): SettingsOf[P];
  /** Asks the provider, and says which settings to save if the update is done. All of the list, or an error. */
  read(schoolId: string, c: Connection<P>, choice: SettingsOf[P]): Promise<{ roster: RosterPerson[]; about: About; settings: SettingsOf[P] }>;
}
