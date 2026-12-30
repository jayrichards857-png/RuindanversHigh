/**
 * Signing in with Google or Clever, after oidc.ts has checked who it is.
 *
 *   linked before            → in (two-step sign-in still applies)
 *   same email, no password  → linked now: the school added this address, and
 *                              the provider vouches that it is theirs
 *   same email, a password   → they type it once, then it is linked
 *   invited, not joined yet  → they use the link in the invitation first
 *   nobody with that email   → no account is made. Schools decide who is in.
 *
 * Clever doesn't check email addresses. So "same email, no password" is never
 * enough there: either the school's list from Clever brought the person in,
 * or they show with their password that the account is theirs.
 *
 * People are recognised by the provider's lasting id, never by email: an
 * address can be given to somebody else later.
 */
import { PROVIDER_NAME, type Provider, type SignInProblem } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { clever, cleverWho } from "./clever";
import { connectionOf } from "./connection-store";
import { endpointsOf, finishConnect, providerReady } from "./connections";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { takeByAddress } from "./limits";
import { FLOW_MINUTES, FLOW_COOKIE, ProviderError, exchangeCode, readFlow, readIdToken, seal, startFlow, unseal, type Claims, type Endpoints } from "./oidc";
import { clientAddress, currentSession, endOldSession, noteCookie, readCookie, signInCookies, visitor, type Visitor } from "./http";
import { findSchoolByCode } from "./repo";
import { afterFirstProof, signInWithPassword, type Account, type SignInResult } from "./sign-in";

export const LINK_COOKIE = "rp_link";

export interface Person {
  subject: string;
  email: string;
  /** Google only: the organization the account belongs to. */
  domain?: string;
  /** Clever only: the schools they are at, to find the HallTempo school. */
  places?: string[];
}
interface LinkNote {
  subject: string;
  email: string;
  provider: Provider;
  schoolId: string;
  schoolCode: string;
  until: number;
}

async function link(t: Tx, provider: Provider, user: { id: string; name: string; email: string }, subject: string, address: string) {
  // The school's list already named this account; the password now proved it.
  const waited = await t.run("UPDATE identities SET confirmed = true WHERE school_id = $1 AND provider = $2 AND subject = $3 AND user_id = $4 AND NOT confirmed", [t.schoolId, provider, subject, user.id]);
  const taken = waited || await t.one("INSERT INTO identities (school_id, provider, subject, user_id, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING 1 AS ok", [t.schoolId, provider, subject, user.id, Date.now()]);
  if (!taken) throw new HttpError(409, `This account, or that ${PROVIDER_NAME[provider]} account, is already linked to another one. Ask an administrator.`);
  await recordAccess(t, "account.linked", { actor: user.name, target: user.name, detail: `Can now sign in with ${PROVIDER_NAME[provider]} (${user.email})`, address });
}

/** Lets the person in, asks for their password once, or says why not. */
export function enter(db: Db, provider: Provider, schoolId: string, schoolName: string, who: Person, v: Visitor): Promise<SignInResult | { kind: "password"; email: string } | { kind: "problem"; code: SignInProblem }> {
  const problem = (code: SignInProblem) => ({ kind: "problem" as const, code });
  return inSchool(db, schoolId, async (t) => {
    const c = await connectionOf(t, provider);
    if (!c?.settings.signIn) return problem("off");
    const USER = "SELECT u.id, u.name, u.email, u.password_hash IS NOT NULL AS has_password, u.totp_since IS NOT NULL AS two_step, m.id AS membership_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active'";
    type User = Account & { has_password: boolean; two_step: boolean };
    const linked = await t.one<User>(`${USER} JOIN identities i ON i.school_id = u.school_id AND i.user_id = u.id AND i.provider = $2 WHERE u.school_id = $1 AND i.subject = $3 AND NOT u.is_demo FOR UPDATE OF u`, [schoolId, provider, who.subject]);
    if (linked && (await t.one("SELECT 1 FROM identities WHERE school_id = $1 AND provider = $2 AND subject = $3 AND confirmed", [schoolId, provider, who.subject]))) return afterFirstProof(t, linked, schoolName, provider, v);
    if (linked) return linked.has_password ? { kind: "password" as const, email: linked.email } : problem("needs-password");

    if ("domains" in c.settings) {
      // Google. Only an organization's account proves that an address is really theirs.
      if (!who.domain) return problem("personal");
      if (!c.settings.domains.includes(who.domain) && !c.settings.domains.includes(who.email.split("@")[1])) return problem("other-domain");
    }
    const user = await t.one<User>(`${USER} WHERE u.school_id = $1 AND u.email = $2 AND NOT u.is_demo FOR UPDATE OF u`, [schoolId, who.email]);
    if (!user) {
      const waiting = await t.one("SELECT 1 FROM invitations WHERE school_id = $1 AND email = $2 AND user_id IS NULL AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $3", [schoolId, who.email, Date.now()]);
      return problem(waiting ? "invited" : provider === "clever" ? "not-linked" : "no-account");
    }
    if (await t.one("SELECT 1 FROM identities WHERE school_id = $1 AND provider = $2 AND user_id = $3", [schoolId, provider, user.id])) return problem("other-account");
    if (user.has_password) return { kind: "password" as const, email: user.email };
    if (provider === "clever") return problem("not-linked"); // the same address proves nothing there
    await link(t, provider, user, who.subject, v.address);
    // A setup link that is still out there has done its job.
    await t.run("UPDATE invitations SET revoked_at = $3 WHERE school_id = $1 AND user_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL", [schoolId, user.id, Date.now()]);
    return afterFirstProof(t, user, schoolName, provider, v);
  });
}

/** Step 1 of signing in: where to send the browser. */
export async function startSignIn(db: Db, provider: Provider, code: string) {
  const at = endpointsOf(provider);
  const school = await findSchoolByCode(db, code);
  const settings = school && !school.is_demo ? (await inSchool(db, school.id, (t) => connectionOf(t, provider)))?.settings : null;
  if (!at || !providerReady(provider) || !school || !settings?.signIn) throw new HttpError(409, `This school doesn't use sign-in with ${PROVIDER_NAME[provider]} right now.`);
  // On a shared computer both would otherwise quietly use whoever was there before.
  const params: Record<string, string> = provider === "google" ? { scope: "openid email profile", prompt: "select_account" } : { district_id: "district" in settings ? settings.district : "", confirmed: "false" };
  return startFlow(at, { provider, why: "sign-in", schoolId: school.id, schoolCode: school.code }, params);
}

/** What Google's signed statement says, as far as we need it. null: no address that is really theirs. */
const fromGoogle = (c: Claims): Person | null =>
  typeof c.email === "string" && c.email_verified === true ? { subject: c.sub, email: c.email.toLowerCase(), domain: typeof c.hd === "string" ? c.hd.toLowerCase() : undefined } : null;

/** Which HallTempo school is somebody at who comes from Clever's own page? */
async function schoolOf(db: Db, who: Person): Promise<{ id: string; code: string; name: string } | "not-linked" | "which-school"> {
  let ids = (await db.all<{ id: string }>("SELECT schools_by_identity('clever', $1) AS id", [who.subject])).map((x) => x.id);
  if (!ids.length && who.places?.length) ids = (await db.all<{ id: string }>("SELECT schools_by_connection('clever', $1) AS id", [who.places])).map((x) => x.id);
  if (ids.length !== 1) return ids.length ? "which-school" : "not-linked";
  return (await inSchool(db, ids[0], (t) => t.one<{ id: string; code: string; name: string }>("SELECT id, code, name FROM schools WHERE id = $1", [ids[0]])))!;
}

const go = (path: string, cookies: string[]) => {
  const res = new Response(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
};

/**
 * The browser comes back from Google or Clever. Always answers with a page of
 * our own, never with an address or a text from the request.
 *
 * Clever also sends people here who clicked HallTempo on Clever's own page.
 * Such a request could be forged (it has no `state`), so nothing in it is
 * used: we start a sign-in of our own, which Clever answers without asking
 * again. This is what Clever's documentation recommends.
 */
export async function callback(req: Request, db: Db, provider: Provider): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const done = noteCookie(req, FLOW_COOKIE, "", 0);
  if (provider === "clever" && !q.has("state") && q.has("code") && providerReady("clever")) {
    await takeByAddress(db, "provider", clientAddress(req), "Too many sign-in attempts from this network.");
    const { url, cookie } = startFlow(clever()!, { provider, why: "portal", schoolId: "", schoolCode: "" }, {});
    return go(url, [noteCookie(req, FLOW_COOKIE, cookie, FLOW_MINUTES)]);
  }
  const flow = readFlow(provider, readCookie(req, FLOW_COOKIE), q.get("state"));
  if (!flow) return go(`/app?problem=expired&with=${provider}`, [done]);
  const connecting = flow.why === "connect";
  const back = (problem: string | null) => go(connecting ? `/app?connection=${problem ?? "ok"}&with=${provider}#preferences` : `/app?${flow.schoolCode ? `school=${encodeURIComponent(flow.schoolCode)}&` : ""}problem=${problem}&with=${provider}`, [done]);
  const code = q.get("code");
  if (!code) return back(q.get("error") === "access_denied" ? "cancelled" : "unavailable");
  try {
    if (connecting) return back(await finishConnect(db, await currentSession(req), flow, code));
    const at: Endpoints | null = endpointsOf(provider);
    if (!at) return back("off");
    const tokens = await exchangeCode(at, flow, code);
    const who = provider === "google" ? fromGoogle(await readIdToken(at, tokens.id_token, flow.nonce)) : await cleverWho(at, tokens, flow.nonce);
    if (!who) return back("no-account");
    if (flow.why === "portal") {
      const found = await schoolOf(db, who);
      if (typeof found === "string") return back(found);
      Object.assign(flow, { schoolId: found.id, schoolCode: found.code });
    }
    const school = await findSchoolByCode(db, flow.schoolCode);
    if (school?.id !== flow.schoolId) return back("off");
    const r = await enter(db, provider, school.id, school.name, who, visitor(req));
    if (r.kind === "problem") return back(r.code);
    if (r.kind === "password") {
      const note: LinkNote = { subject: who.subject, email: r.email, provider, schoolId: school.id, schoolCode: school.code, until: Date.now() + FLOW_MINUTES * 60_000 };
      return go(`/app?school=${encodeURIComponent(school.code)}&link=${provider}`, [done, noteCookie(req, LINK_COOKIE, seal("link", note), FLOW_MINUTES)]);
    }
    // After the #, so it stays in this browser. Useless without the code from their phone.
    if (r.kind === "code") return go(`/app?school=${encodeURIComponent(school.code)}#step=${r.challenge}`, [done]);
    await endOldSession(req);
    return go("/app", [done, ...signInCookies(req, r)]);
  } catch (e) {
    if (e instanceof ProviderError) return back(e.code);
    throw e;
  }
}

/** The one time they type their password, so that the accounts are linked. */
export async function linkWithPassword(req: Request, db: Db, password: unknown): Promise<SignInResult> {
  const note = unseal<LinkNote>("link", readCookie(req, LINK_COOKIE));
  if (!note) throw new HttpError(410, "That took too long. Please start again.");
  const v = visitor(req);
  return signInWithPassword(db, { code: note.schoolCode, email: note.email, password }, v, async (t, user) => {
    if (t.schoolId !== note.schoolId) throw new HttpError(410, "That took too long. Please start again.");
    await link(t, note.provider, user, note.subject, v.address);
  });
}

/** Someone takes Google or Clever off their own account. They need a password first, or they'd be locked out. */
export async function unlinkOwn(db: Db, session: { schoolId: string; userId: string; userName: string; hasPassword: boolean }, provider: Provider) {
  if (!session.hasPassword) throw new HttpError(409, `You only sign in with ${PROVIDER_NAME[provider]}. Set a password first (“Forgot your password?” on the sign-in page, or ask an administrator for a link).`);
  await inSchool(db, session.schoolId, async (t) => {
    if (!(await t.run("DELETE FROM identities WHERE school_id = $1 AND provider = $2 AND user_id = $3", [t.schoolId, provider, session.userId]))) throw new HttpError(404, "That isn't linked.");
    await recordAccess(t, "account.linked", { actor: session.userName, target: session.userName, detail: `No longer signs in with ${PROVIDER_NAME[provider]}` });
  });
}
