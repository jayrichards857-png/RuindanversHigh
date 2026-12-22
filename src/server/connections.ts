/**
 * A school's own link to Google Workspace (and Clever). An administrator turns
 * it on and off in Settings, Google and Clever.
 *
 *   connect     go to Google and back; saves the school's domain and, if they
 *               agreed, lasting read-only access to the list of people
 *   preview     what bringing people in would do, for the folders they chose
 *   apply       does it, and remembers the choices
 *   disconnect  takes the access back at Google and forgets it here
 *
 * syncAll() repeats `apply` every night for schools that turned that on. It
 * stops, and asks a person, when suspiciously many people would leave.
 */
import { bool, isObj, oneOf, str, ValidationError } from "@/lib/commands";
import { FOLDER_CHOICES, suggestChoice, type ConnectProblem, type FolderChoice, type Provider } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { confirmIdentity } from "./account";
import { asAdmin, readAsAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import { inSchool, lockSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { ConnectionLost, PEOPLE_SCOPE, asRoster, foldersOf, google, googleIsStandIn, googlePeople, revokeGoogle, type GooglePerson } from "./google";
import type { Visitor } from "./http";
import { log } from "./log";
import { ProviderError, exchangeCode, readIdToken, startFlow, type Flow } from "./oidc";
import { applyRoster, counts, planRoster, tooManyLeaving, type RosterPlan } from "./roster";
import { decryptSecret, encryptSecret, secretsReady } from "./secrets";

/** What a school chose. Kept in connections.settings_json. */
export interface GoogleSettings {
  signIn: boolean;
  /** Proved by signing in with an account from there, never typed in. */
  domains: string[];
  /** Only look in this folder of the Google Workspace: a district often shares one. */
  inside: string;
  folders: Record<string, FolderChoice>;
  nightly: boolean;
}
const NEW: GoogleSettings = { signIn: true, domains: [], inside: "/", folders: {}, nightly: false };

interface Row {
  settings_json: Partial<GoogleSettings>;
  refresh_token: string | null;
  account: string;
  connected_by: string;
  connected_at: number;
  problem: string | null;
}
const secretOf = (schoolId: string, p: Provider) => `${schoolId}:${p}`;
export const connectionOf = async (t: Tx, p: Provider) => {
  const row = await t.one<Row>("SELECT settings_json, refresh_token, account, connected_by, connected_at, problem FROM connections WHERE school_id = $1 AND provider = $2", [t.schoolId, p]);
  return row && { ...row, settings: { ...NEW, ...row.settings_json } };
};
type Connection = NonNullable<Awaited<ReturnType<typeof connectionOf>>>;

/** The server has what it needs: credentials from Google, and a key to protect tokens with. */
export const providerReady = (p: Provider) => p === "google" && google() !== null && secretsReady();

/** Ways to sign in to this school besides a password, for the sign-in page. */
export const signInWays = (db: Db, schoolId: string): Promise<Provider[]> =>
  inSchool(db, schoolId, async (t) => (await t.all<{ provider: Provider }>("SELECT provider FROM connections WHERE school_id = $1 AND coalesce((settings_json ->> 'signIn')::boolean, true)", [schoolId])).map((r) => r.provider).filter(providerReady));

/* ------------------------------- Looking ------------------------------- */

const ONLY_WAY = "SELECT count(*)::int AS n FROM identities i JOIN users u ON u.id = i.user_id AND u.password_hash IS NULL JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE i.school_id = $1 AND i.provider = $2";

export function listConnections(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const c = await connectionOf(t, "google");
    const runs = await t.all<{ started_at: number; ok: boolean | null; by: string; result_json: Record<string, unknown> }>("SELECT started_at, ok, by, result_json FROM sync_runs WHERE school_id = $1 AND source = 'google' ORDER BY id DESC LIMIT 8", [t.schoolId]);
    return {
      google: {
        /** False: whoever runs the server has not added Google's credentials yet. */
        available: providerReady("google"),
        testStandIn: googleIsStandIn(),
        connected: !c ? null : { account: c.account, by: c.connected_by, at: c.connected_at, problem: c.problem, people: c.refresh_token !== null, ...c.settings, onlyWay: (await t.one<{ n: number }>(ONLY_WAY, [t.schoolId, "google"]))!.n },
        runs: runs.map((r) => ({ at: r.started_at, ok: r.ok, by: r.by, ...r.result_json })),
      },
    };
  });
}

/* ------------------------------ Connecting ------------------------------ */

const adminOnly = (s: Session) => {
  if (s.role !== "admin") throw new HttpError(403, "Only administrators can manage people and devices.");
};

/** Step 1: where to send the administrator's browser, and the note to keep in it. */
export async function startConnect(db: Db, session: Session, body: Record<string, unknown>, v: Visitor) {
  adminOnly(session);
  const people = bool(body, "people") ?? false;
  await confirmIdentity(db, session, body.password, v);
  await readAsAdmin(db, session, requireRealSchool);
  const at = google();
  if (!at || !secretsReady()) throw new HttpError(409, "This server has no Google credentials yet. Whoever runs it can add them (docs/google.md).");
  return startFlow(
    at,
    { provider: "google", why: "connect", schoolId: session.schoolId, schoolCode: session.schoolCode, userId: session.userId, people },
    // "consent" makes Google show what is allowed every time, and is what gives lasting access.
    people ? { scope: `openid email profile ${PEOPLE_SCOPE}`, access_type: "offline", prompt: "consent select_account" } : { scope: "openid email profile", prompt: "select_account" },
  );
}

/** Step 2: the administrator is back. Returns what went wrong, or null. */
export async function finishConnect(db: Db, session: Session | null, flow: Flow & { nonce: string }, code: string): Promise<ConnectProblem | null> {
  // The same administrator, still signed in at the same school.
  if (!session || session.userId !== flow.userId || session.schoolId !== flow.schoolId || session.role !== "admin") return "expired";
  const at = google()!;
  const tokens = await exchangeCode(at, flow as Parameters<typeof exchangeCode>[1], code);
  const giveBack = async (p: ConnectProblem) => {
    if (tokens.refresh_token) await revokeGoogle(tokens.refresh_token); // keep nothing we don't use
    return p;
  };
  const who = await readIdToken(at, tokens.id_token, flow.nonce);
  const domain = typeof who.hd === "string" ? who.hd.toLowerCase() : "";
  if (!domain) return giveBack("personal");
  if (flow.people) {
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
    const settings: GoogleSettings = { ...(old?.settings ?? NEW), signIn: true, domains: [...new Set([...(old?.settings.domains ?? []), domain])] };
    const refresh = flow.people ? encryptSecret(tokens.refresh_token!, secretOf(session.schoolId, "google")) : (old?.refresh_token ?? null);
    const account = flow.people || !old?.refresh_token ? String(who.email ?? "") : old.account;
    await t.run(
      `INSERT INTO connections (school_id, provider, settings_json, refresh_token, account, connected_by, connected_at) VALUES ($1, 'google', $2, $3, $4, $5, $6)
       ON CONFLICT (school_id, provider) DO UPDATE SET settings_json = excluded.settings_json, refresh_token = excluded.refresh_token, account = excluded.account, connected_by = excluded.connected_by, connected_at = excluded.connected_at, problem = NULL`,
      [session.schoolId, toJson(settings), refresh, account, session.userName, Date.now()],
    );
    await recordAccess(t, "connection.on", { actor: session.userName, target: "Google Workspace", detail: `${settings.domains.join(", ")}. ${flow.people ? `May see the list of people, allowed by ${account}` : "Sign-in only"}` });
  });
  return null;
}

/** Takes the access back at Google, forgets it here, and ends sign-ins that came through it. */
async function disconnect(db: Db, session: Session, body: Record<string, unknown>, v: Visitor) {
  await confirmIdentity(db, session, body.password, v);
  const token = await asAdmin(db, session, async (t) => {
    const c = await connectionOf(t, "google");
    if (!c) throw new HttpError(404, "Google isn't connected.");
    await t.run("DELETE FROM connections WHERE school_id = $1 AND provider = 'google'", [t.schoolId]);
    const ended = await t.run("DELETE FROM sessions WHERE school_id = $1 AND via = 'google' AND token_hash <> $2", [t.schoolId, session.tokenHash]);
    await recordAccess(t, "connection.off", { actor: session.userName, target: "Google Workspace", detail: `${ended} people who had signed in with Google were signed out` });
    return c.refresh_token;
  });
  if (!token) return { ok: true, revoked: true };
  let revoked = false;
  try {
    revoked = await revokeGoogle(decryptSecret(token, secretOf(session.schoolId, "google")));
  } catch {
    /* an older key: the token can't be read any more, so it can't be used either */
  }
  // If Google didn't answer, the administrator is told how to take it back there.
  return { ok: true, revoked };
}

/* --------------------------- Bringing people in --------------------------- */

function parseChoices(body: Record<string, unknown>, saved: GoogleSettings): Pick<GoogleSettings, "inside" | "folders"> {
  const path = (v: unknown): v is string => typeof v === "string" && v.startsWith("/") && v.length <= 500;
  const inside = body.inside === undefined ? saved.inside : body.inside;
  if (!path(inside)) throw new ValidationError("Choose a folder from the list.");
  if (body.folders === undefined) return { inside, folders: saved.folders };
  if (!isObj(body.folders)) throw new ValidationError("folders must be an object");
  const list = Object.entries(body.folders);
  if (list.length > 1000 || !list.every(([k, x]) => path(k) && FOLDER_CHOICES.includes(x as FolderChoice))) throw new ValidationError("Choose what to do with each folder from the list.");
  return { inside, folders: Object.fromEntries(list) as GoogleSettings["folders"] };
}

/** Remembers a problem so the next administrator who looks knows, and passes it on. */
async function readingPeople(db: Db, schoolId: string, c: Connection, inside: string): Promise<GooglePerson[]> {
  const at = google();
  if (!at || !c.refresh_token) throw new HttpError(409, "Connect Google with access to your list of people first.");
  try {
    const people = await googlePeople(at, { refresh: decryptSecret(c.refresh_token, secretOf(schoolId, "google")) }, inside);
    if (c.problem) await inSchool(db, schoolId, (t) => t.run("UPDATE connections SET problem = NULL WHERE school_id = $1 AND provider = 'google'", [schoolId]));
    return people;
  } catch (e) {
    if (e instanceof ConnectionLost) {
      await inSchool(db, schoolId, (t) => t.run("UPDATE connections SET problem = $2 WHERE school_id = $1 AND provider = 'google'", [schoolId, e.message]));
      throw new HttpError(409, e.message);
    }
    if (e instanceof ProviderError) throw new HttpError(502, "Google didn't answer the way it should. Nothing was changed. Please try again in a few minutes.");
    throw e;
  }
}

const onList = async (t: Tx) => (await t.one<{ n: number }>("SELECT count(*)::int AS n FROM identities i JOIN memberships m ON m.user_id = i.user_id AND m.status = 'active' WHERE i.school_id = $1 AND i.provider = 'google' AND i.on_roster", [t.schoolId]))!.n;

export interface GooglePreview {
  folders: { path: string; people: number; suggestion: FolderChoice | null }[];
  inside: string;
  choices: GoogleSettings["folders"];
  plan: RosterPlan;
  /** So many would leave that it is probably a mistake. */
  tooMany: boolean;
}

async function bringIn(db: Db, session: Session, body: Record<string, unknown>, apply: boolean): Promise<GooglePreview & { applied: boolean }> {
  const c = await readAsAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    return connectionOf(t, "google");
  });
  if (!c) throw new HttpError(404, "Google isn't connected.");
  const choice = parseChoices(body, c.settings);
  const started = Date.now();
  const people = await readingPeople(db, session.schoolId, c, choice.inside); // before the school's turn is taken: this can take a while
  const roster = asRoster(people, choice.folders);
  const about = { folders: foldersOf(people).map((f) => ({ ...f, suggestion: suggestChoice(f.path) })), inside: choice.inside, choices: choice.folders };
  if (!apply)
    return readAsAdmin(db, session, async (t) => {
      const plan = await planRoster(t, "google", roster, true);
      return { ...about, plan, tooMany: tooManyLeaving(plan, await onList(t)), applied: false };
    });

  const expect = isObj(body.expect) ? body.expect : {};
  const nightly = bool(body, "nightly") ?? false;
  return asAdmin(db, session, async (t) => {
    const still = await connectionOf(t, "google");
    if (!still || still.refresh_token !== c.refresh_token) throw new HttpError(409, "The connection to Google changed while you were looking. Please start again.");
    const tooMany = tooManyLeaving(await planRoster(t, "google", roster, true), await onList(t));
    const { plan } = await applyRoster(t, "google", roster, session.userName, true);
    // What is done must be what was shown. Throwing undoes all of it.
    if (plan.add.length !== expect.add || plan.change.length !== expect.change || plan.leave.length !== expect.leave) throw new HttpError(409, "Something changed while you were looking. Check the new list and try again.");
    if (tooMany && body.sure !== true) throw new HttpError(409, "Many people would lose access. Confirm that this is right.");
    // Addresses in the school's own Google Workspace: people from there may sign in.
    const domains = [...new Set([...still.settings.domains, ...roster.map((p) => p.email.split("@")[1])])].slice(0, 50);
    await t.run("UPDATE connections SET settings_json = $2 WHERE school_id = $1 AND provider = 'google'", [t.schoolId, toJson({ ...still.settings, ...choice, nightly, domains })]);
    if (nightly !== still.settings.nightly) await recordAccess(t, "connection.changed", { actor: session.userName, target: "Google Workspace", detail: `Nightly updates ${nightly ? "on" : "off"}` });
    await t.run("INSERT INTO sync_runs (school_id, source, started_at, finished_at, ok, by, result_json) VALUES ($1, 'google', $2, $3, true, $4, $5)", [t.schoolId, started, Date.now(), session.userName, toJson(counts(plan))]);
    return { ...about, plan, tooMany, applied: true };
  });
}

/** Everything an administrator can do with a connection. */
export async function connectionAction(db: Db, session: Session, body: unknown, v: Visitor): Promise<object> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  adminOnly(session);
  oneOf(body, "provider", ["google"] as const);
  switch (str(body, "action", { max: 20 })) {
    case "disconnect":
      return disconnect(db, session, body, v);
    case "preview":
      return bringIn(db, session, body, false);
    case "apply":
      return bringIn(db, session, body, true);
    case "sign-in": {
      const on = bool(body, "on", false)!;
      await asAdmin(db, session, async (t) => {
        const c = await connectionOf(t, "google");
        if (!c) throw new HttpError(404, "Google isn't connected.");
        await t.run("UPDATE connections SET settings_json = $2 WHERE school_id = $1 AND provider = 'google'", [t.schoolId, toJson({ ...c.settings, signIn: on })]);
        await recordAccess(t, "connection.changed", { actor: session.userName, target: "Google Workspace", detail: `Sign in with Google ${on ? "on" : "off"}` });
      });
      return { ok: true };
    }
    default:
      throw new ValidationError("Unknown action");
  }
}

/* --------------------------------- Nightly -------------------------------- */

/** One school's nightly update. Returns what happened, in plain words. */
async function syncSchool(db: Db, schoolId: string): Promise<"done" | "stopped" | "nothing to do"> {
  const c = await inSchool(db, schoolId, (t) => connectionOf(t, "google"));
  if (!c?.refresh_token || !c.settings.nightly) return "nothing to do";
  const started = Date.now();
  const finish = (t: Tx, ok: boolean, result: object) => t.run("INSERT INTO sync_runs (school_id, source, started_at, finished_at, ok, by, result_json) VALUES ($1, 'google', $2, $3, $4, 'Automatic', $5)", [schoolId, started, Date.now(), ok, toJson(result)]);
  let people: GooglePerson[];
  try {
    people = await readingPeople(db, schoolId, c, c.settings.inside);
  } catch (e) {
    await inSchool(db, schoolId, (t) => finish(t, false, { error: e instanceof HttpError ? e.message : "Something went wrong on the RealPass server. Nothing was changed." }));
    if (!(e instanceof HttpError)) log.error("a nightly roster update failed", e, { school: schoolId });
    return "stopped";
  }
  const roster = asRoster(people, c.settings.folders);
  return inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const still = await connectionOf(t, "google");
    if (!still?.settings.nightly || still.refresh_token !== c.refresh_token) return "nothing to do";
    const plan = await planRoster(t, "google", roster, true);
    if (tooManyLeaving(plan, await onList(t))) {
      const error = `${plan.leave.length} people are no longer in the folders you chose. That is a lot, so nothing was changed. Check the folders and update by hand.`;
      await t.run("UPDATE connections SET problem = $2 WHERE school_id = $1 AND provider = 'google'", [schoolId, error]);
      await finish(t, false, { ...counts(plan), error });
      return "stopped";
    }
    await finish(t, true, counts((await applyRoster(t, "google", roster, "Automatic update", true)).plan));
    const fresh = foldersOf(people).filter((f) => !Object.hasOwn(c.settings.folders, f.path) && suggestChoice(f.path)).length;
    if (fresh) log.info("a school has new Google folders nobody chose for", { school: schoolId, folders: fresh });
    return "done";
  });
}

/** For `npm run roster:sync`, once a night. One school's trouble never stops the next. */
export async function syncAll(db: Db): Promise<{ done: number; stopped: number }> {
  const r = { done: 0, stopped: 0 };
  if (!providerReady("google")) return r;
  for (const { id } of await db.all<{ id: string }>("SELECT all_school_ids() AS id")) {
    const how = await syncSchool(db, id).catch((e) => (log.error("a nightly roster update failed", e, { school: id }), "stopped" as const));
    if (how === "done") r.done++;
    if (how === "stopped") r.stopped++;
  }
  return r;
}
