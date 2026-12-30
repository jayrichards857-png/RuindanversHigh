/**
 * A school's own link to Google Workspace or Clever. An administrator turns it
 * on and off in Settings, Google and Clever.
 *
 *   connect     go there and back; saves whose list it is
 *   preview     what bringing people in would do
 *   apply       does it, and remembers the choices
 *   disconnect  takes the access back and forgets it here
 *
 * syncAll() repeats `apply` every night for schools that turned that on. It
 * stops, and asks a person, when suspiciously many people would leave.
 *
 * What differs between the two is in google-connection.ts and
 * clever-connection.ts.
 */
import { bool, isObj, oneOf, str, ValidationError } from "@/lib/commands";
import { PROVIDER_NAME, type ConnectProblem, type Provider } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { confirmIdentity } from "./account";
import { asAdmin, readAsAdmin, requireRealSchool } from "./accounts";
import type { Session } from "./auth";
import { clever, cleverIsStandIn } from "./clever";
import { cleverSource, finishClever, type CleverAbout } from "./clever-connection";
import { PLACE, connectionOf, saveSettings, setProblem, type Connection, type PeopleSource, type SettingsOf } from "./connection-store";
import { inSchool, lockSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { google, googleIsStandIn } from "./google";
import { finishGoogle, googleConnectParams, googleSource, takeBackGoogle, type GoogleAbout } from "./google-connection";
import type { Visitor } from "./http";
import { log } from "./log";
import { ConnectionLost, ProviderError, exchangeCode, startFlow, type Endpoints, type Flow } from "./oidc";
import { applyRoster, counts, planRoster, tooManyLeaving, type RosterPlan } from "./roster";
import { secretsReady } from "./secrets";

export const PROVIDERS = ["google", "clever"] as const;
export const endpointsOf = (p: Provider): Endpoints | null => (p === "google" ? google() : clever());
const SOURCES: { google: PeopleSource<"google", GoogleAbout>; clever: PeopleSource<"clever", CleverAbout> } = { google: googleSource, clever: cleverSource };
/** Both do the same for any provider. TypeScript can't see that the two halves always match, so it is told here, once. */
const sourceOf = <P extends Provider>(p: P) => SOURCES[p] as unknown as PeopleSource<P, object>;

/** The server has what it needs: credentials from the provider, and a key to protect what it saves. */
export const providerReady = (p: Provider) => endpointsOf(p) !== null && secretsReady();

/** Ways to sign in to this school besides a password, for the sign-in page. */
export const signInWays = (db: Db, schoolId: string): Promise<Provider[]> =>
  inSchool(db, schoolId, async (t) => (await t.all<{ provider: Provider }>("SELECT provider FROM connections WHERE school_id = $1 AND coalesce((settings_json ->> 'signIn')::boolean, true) ORDER BY provider DESC", [schoolId])).map((r) => r.provider).filter(providerReady));

/* ------------------------------- Looking ------------------------------- */

const ONLY_WAY = "SELECT count(*)::int AS n FROM identities i JOIN users u ON u.id = i.user_id AND u.password_hash IS NULL JOIN memberships m ON m.user_id = u.id AND m.status = 'active' WHERE i.school_id = $1 AND i.provider = $2 AND NOT EXISTS (SELECT 1 FROM identities x WHERE x.school_id = i.school_id AND x.user_id = i.user_id AND x.provider <> i.provider AND x.confirmed)";

async function look<P extends Provider>(t: Tx, p: P) {
  const c = await connectionOf(t, p);
  const runs = await t.all<{ started_at: number; ok: boolean | null; by: string; result_json: Record<string, unknown> }>("SELECT started_at, ok, by, result_json FROM sync_runs WHERE school_id = $1 AND source = $2 ORDER BY id DESC LIMIT 8", [t.schoolId, p]);
  return {
    /** False: whoever runs the server has not added this provider's credentials yet. */
    available: providerReady(p),
    connected: !c ? null : { account: c.account, by: c.connected_by, at: c.connected_at, problem: c.problem, people: sourceOf(p).ready(c), ...c.settings, onlyWay: (await t.one<{ n: number }>(ONLY_WAY, [t.schoolId, p]))!.n },
    runs: runs.map((r) => ({ at: r.started_at, ok: r.ok, by: r.by, ...r.result_json })),
  };
}

export function listConnections(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    return { google: { ...(await look(t, "google")), testStandIn: googleIsStandIn() }, clever: { ...(await look(t, "clever")), testStandIn: cleverIsStandIn() } };
  });
}

/* ------------------------------ Connecting ------------------------------ */

const adminOnly = (s: Session) => {
  if (s.role !== "admin") throw new HttpError(403, "Only administrators can manage people and devices.");
};

/** Step 1: where to send the administrator's browser, and the note to keep in it. */
export async function startConnect(db: Db, session: Session, body: Record<string, unknown>, v: Visitor) {
  adminOnly(session);
  const provider = oneOf(body, "provider", PROVIDERS)!;
  const { people, params } = provider === "google" ? googleConnectParams(body) : { people: true, params: {} };
  await confirmIdentity(db, session, body.password, v);
  await readAsAdmin(db, session, requireRealSchool);
  const at = endpointsOf(provider);
  if (!at || !secretsReady()) throw new HttpError(409, `This server has no ${PROVIDER_NAME[provider]} credentials yet. Whoever runs it can add them (docs/${provider}.md).`);
  return startFlow(at, { provider, why: "connect", schoolId: session.schoolId, schoolCode: session.schoolCode, userId: session.userId, people }, params);
}

/** Step 2: the administrator is back. Returns what went wrong, or null. */
export async function finishConnect(db: Db, session: Session | null, flow: Parameters<typeof exchangeCode>[1] & Flow, code: string): Promise<ConnectProblem | null> {
  // The same administrator, still signed in at the same school.
  if (!session || session.userId !== flow.userId || session.schoolId !== flow.schoolId || session.role !== "admin") return "expired";
  const tokens = await exchangeCode(endpointsOf(flow.provider)!, flow, code);
  return flow.provider === "google" ? finishGoogle(db, session, tokens, flow.nonce, flow.people === true) : finishClever(db, session, tokens, flow.nonce);
}

/** Takes the access back, forgets it here, and ends sign-ins that came through it. */
async function disconnect(db: Db, session: Session, p: Provider, body: Record<string, unknown>, v: Visitor) {
  await confirmIdentity(db, session, body.password, v);
  const token = await asAdmin(db, session, async (t) => {
    const c = await connectionOf(t, p);
    if (!c) throw new HttpError(404, `${PROVIDER_NAME[p]} isn't connected.`);
    await t.run("DELETE FROM connections WHERE school_id = $1 AND provider = $2", [t.schoolId, p]);
    const ended = await t.run("DELETE FROM sessions WHERE school_id = $1 AND via = $2 AND token_hash <> $3", [t.schoolId, p, session.tokenHash]);
    await recordAccess(t, "connection.off", { actor: session.userName, target: PLACE[p], detail: `${ended} people who had signed in with ${PROVIDER_NAME[p]} were signed out` });
    return c.refresh_token;
  });
  // If Google didn't answer, the administrator is told how to take it back there. Clever: nothing was saved.
  return { ok: true, revoked: token ? await takeBackGoogle(session.schoolId, token) : true };
}

/* --------------------------- Bringing people in --------------------------- */

/** Asks the provider. Remembers a problem so the next administrator who looks knows, and passes it on. */
async function reading<P extends Provider>(db: Db, schoolId: string, p: P, c: Connection<P>, choice: SettingsOf[P]) {
  try {
    const r = await sourceOf(p).read(schoolId, c, choice);
    if (c.problem) await inSchool(db, schoolId, (t) => setProblem(t, p, null));
    return r;
  } catch (e) {
    if (e instanceof ConnectionLost) {
      await inSchool(db, schoolId, (t) => setProblem(t, p, e.message));
      throw new HttpError(409, e.message);
    }
    if (e instanceof ProviderError) {
      log.info("a list of people could not be read", { school: schoolId, provider: p, why: e.message });
      throw new HttpError(502, `${PROVIDER_NAME[p]} didn't answer the way it should. Nothing was changed. Please try again in a few minutes.`);
    }
    throw e;
  }
}

const onList = async (t: Tx, p: Provider) => (await t.one<{ n: number }>("SELECT count(*)::int AS n FROM identities i JOIN memberships m ON m.user_id = i.user_id AND m.status = 'active' WHERE i.school_id = $1 AND i.provider = $2 AND i.on_roster", [t.schoolId, p]))!.n;
const saveRun = (t: Tx, p: Provider, started: number, ok: boolean, by: string, result: object) =>
  t.run("INSERT INTO sync_runs (school_id, source, started_at, finished_at, ok, by, result_json) VALUES ($1, $2, $3, $4, $5, $6, $7)", [t.schoolId, p, started, Date.now(), ok, by, toJson(result)]);

export interface Preview {
  plan: RosterPlan;
  /** So many would leave that it is probably a mistake. */
  tooMany: boolean;
  applied: boolean;
}
export type GooglePreview = Preview & GoogleAbout;
export type CleverPreview = Preview & CleverAbout;

async function bringIn<P extends Provider>(db: Db, session: Session, p: P, body: Record<string, unknown>, apply: boolean): Promise<Preview> {
  const source = sourceOf(p);
  const c = await readAsAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    return connectionOf(t, p);
  });
  if (!c) throw new HttpError(404, `${PROVIDER_NAME[p]} isn't connected.`);
  const choice = source.choice(body, c.settings);
  const started = Date.now();
  const { roster, about, settings } = await reading(db, session.schoolId, p, c, choice); // before the school's turn is taken: this can take a while
  if (!apply)
    return readAsAdmin(db, session, async (t) => {
      const plan = await planRoster(t, p, roster, true);
      return { ...about, plan, tooMany: tooManyLeaving(plan, await onList(t, p)), applied: false };
    });

  if (!source.ready({ ...c, settings })) throw new ValidationError("Choose your school first.");
  const expect = isObj(body.expect) ? body.expect : {};
  const nightly = bool(body, "nightly") ?? false;
  const other: Provider = p === "google" ? "clever" : "google";
  return asAdmin(db, session, async (t) => {
    // Two lists would take turns removing and adding whoever is only on one of them.
    if ((await connectionOf(t, other))?.settings.nightly) throw new HttpError(409, `${PROVIDER_NAME[other]} already updates your list of people every night. Turn that off there first. People can still sign in with both.`);
    const still = await connectionOf(t, p);
    if (!still || still.connected_at !== c.connected_at) throw new HttpError(409, `The connection to ${PROVIDER_NAME[p]} changed while you were looking. Please start again.`);
    const tooMany = tooManyLeaving(await planRoster(t, p, roster, true), await onList(t, p));
    const { plan } = await applyRoster(t, p, roster, session.userName, true);
    // What is done must be what was shown. Throwing undoes all of it.
    if (plan.add.length !== expect.add || plan.change.length !== expect.change || plan.leave.length !== expect.leave) throw new HttpError(409, "Something changed while you were looking. Check the new list and try again.");
    if (tooMany && body.sure !== true) throw new HttpError(409, "Many people would lose access. Confirm that this is right.");
    await saveSettings(t, p, { ...settings, signIn: still.settings.signIn, nightly });
    if (nightly !== still.settings.nightly) await recordAccess(t, "connection.changed", { actor: session.userName, target: PLACE[p], detail: `Nightly updates ${nightly ? "on" : "off"}` });
    await saveRun(t, p, started, true, session.userName, counts(plan));
    return { ...about, plan, tooMany, applied: true };
  });
}

/** Everything an administrator can do with a connection. */
export async function connectionAction(db: Db, session: Session, body: unknown, v: Visitor): Promise<object> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  adminOnly(session);
  const p = oneOf(body, "provider", PROVIDERS)!;
  switch (str(body, "action", { max: 20 })) {
    case "disconnect":
      return disconnect(db, session, p, body, v);
    case "preview":
      return bringIn(db, session, p, body, false);
    case "apply":
      return bringIn(db, session, p, body, true);
    case "sign-in": {
      const on = bool(body, "on", false)!;
      await asAdmin(db, session, async (t) => {
        const c = await connectionOf(t, p);
        if (!c) throw new HttpError(404, `${PROVIDER_NAME[p]} isn't connected.`);
        await saveSettings(t, p, { ...c.settings, signIn: on });
        await recordAccess(t, "connection.changed", { actor: session.userName, target: PLACE[p], detail: `Sign in with ${PROVIDER_NAME[p]} ${on ? "on" : "off"}` });
      });
      return { ok: true };
    }
    default:
      throw new ValidationError("Unknown action");
  }
}

/* --------------------------------- Nightly -------------------------------- */

/** One school's nightly update from one provider. */
async function syncSchool<P extends Provider>(db: Db, schoolId: string, p: P): Promise<"done" | "stopped" | "nothing to do"> {
  const c = await inSchool(db, schoolId, (t) => connectionOf(t, p));
  if (!c || !c.settings.nightly || !sourceOf(p).ready(c)) return "nothing to do";
  const started = Date.now();
  let read: Awaited<ReturnType<typeof reading<P>>>;
  try {
    read = await reading(db, schoolId, p, c, c.settings);
  } catch (e) {
    await inSchool(db, schoolId, (t) => saveRun(t, p, started, false, "Automatic", { error: e instanceof HttpError ? e.message : "Something went wrong on the HallTempo server. Nothing was changed." }));
    if (!(e instanceof HttpError)) log.error("a nightly roster update failed", e, { school: schoolId });
    return "stopped";
  }
  return inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const still = await connectionOf(t, p);
    if (!still?.settings.nightly || still.connected_at !== c.connected_at) return "nothing to do";
    const plan = await planRoster(t, p, read.roster, true);
    if (tooManyLeaving(plan, await onList(t, p))) {
      const error = `${plan.leave.length} people are no longer on the list from ${PROVIDER_NAME[p]}. That is a lot, so nothing was changed. Check there, and update by hand.`;
      await setProblem(t, p, error);
      await saveRun(t, p, started, false, "Automatic", { ...counts(plan), error });
      return "stopped";
    }
    await saveRun(t, p, started, true, "Automatic", counts((await applyRoster(t, p, read.roster, "Automatic update", true)).plan));
    return "done";
  });
}

/** For `npm run roster:sync`, once a night. One school's trouble never stops the next. */
export async function syncAll(db: Db): Promise<{ done: number; stopped: number }> {
  const r = { done: 0, stopped: 0 };
  const ready = PROVIDERS.filter(providerReady);
  if (!ready.length) return r;
  for (const { id } of await db.all<{ id: string }>("SELECT all_school_ids() AS id"))
    for (const p of ready) {
      const how = await syncSchool(db, id, p).catch((e) => (log.error("a nightly roster update failed", e, { school: id }), "stopped" as const));
      if (how === "done") r.done++;
      if (how === "stopped") r.stopped++;
    }
  return r;
}
