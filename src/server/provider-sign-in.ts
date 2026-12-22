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
 * People are recognised by the provider's lasting id, never by email: an
 * address can be given to somebody else later.
 */
import { PROVIDER_NAME, type Provider, type SignInProblem } from "@/lib/providers";
import { recordAccess } from "./access-log";
import { connectionOf, finishConnect, providerReady } from "./connections";
import { inSchool, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { google } from "./google";
import { FLOW_MINUTES, FLOW_COOKIE, ProviderError, exchangeCode, readFlow, readIdToken, seal, startFlow, unseal } from "./oidc";
import { currentSession, endOldSession, noteCookie, readCookie, signInCookies, visitor, type Visitor } from "./http";
import { findSchoolByCode } from "./repo";
import { afterFirstProof, signInWithPassword, type Account, type SignInResult } from "./sign-in";

export const LINK_COOKIE = "rp_link";

export interface Person {
  subject: string;
  email: string;
  /** Google only: the organization the account belongs to. */
  domain?: string;
}
interface LinkNote extends Person {
  provider: Provider;
  schoolId: string;
  schoolCode: string;
  until: number;
}

async function link(t: Tx, provider: Provider, user: { id: string; name: string; email: string }, subject: string, address: string) {
  const taken = await t.one("INSERT INTO identities (school_id, provider, subject, user_id, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING 1 AS ok", [t.schoolId, provider, subject, user.id, Date.now()]);
  if (!taken) throw new HttpError(409, `This account, or that ${PROVIDER_NAME[provider]} account, is already linked to another one. Ask an administrator.`);
  await recordAccess(t, "account.linked", { actor: user.name, target: user.name, detail: `Can now sign in with ${PROVIDER_NAME[provider]} (${user.email})`, address });
}

/** Lets the person in, asks for their password once, or says why not. */
export function enter(db: Db, provider: Provider, schoolId: string, schoolName: string, who: Person, v: Visitor): Promise<SignInResult | { kind: "password" } | { kind: "problem"; code: SignInProblem }> {
  const problem = (code: SignInProblem) => ({ kind: "problem" as const, code });
  return inSchool(db, schoolId, async (t) => {
    const c = await connectionOf(t, provider);
    if (!c?.settings.signIn) return problem("off");
    const USER = "SELECT u.id, u.name, u.email, u.password_hash IS NOT NULL AS has_password, u.totp_since IS NOT NULL AS two_step, m.id AS membership_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.status = 'active'";
    type User = Account & { has_password: boolean; two_step: boolean };
    const linked = await t.one<User>(`${USER} JOIN identities i ON i.school_id = u.school_id AND i.user_id = u.id AND i.provider = $2 WHERE u.school_id = $1 AND i.subject = $3 AND NOT u.is_demo FOR UPDATE OF u`, [schoolId, provider, who.subject]);
    if (linked) return afterFirstProof(t, linked, schoolName, provider, v);

    if (provider === "google") {
      // Only an organization's account proves that an address is really theirs.
      if (!who.domain) return problem("personal");
      if (!c.settings.domains.includes(who.domain) && !c.settings.domains.includes(who.email.split("@")[1])) return problem("other-domain");
    }
    const user = await t.one<User>(`${USER} WHERE u.school_id = $1 AND u.email = $2 AND NOT u.is_demo FOR UPDATE OF u`, [schoolId, who.email]);
    if (!user) {
      const waiting = await t.one("SELECT 1 FROM invitations WHERE school_id = $1 AND email = $2 AND user_id IS NULL AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $3", [schoolId, who.email, Date.now()]);
      return problem(waiting ? "invited" : "no-account");
    }
    if (await t.one("SELECT 1 FROM identities WHERE school_id = $1 AND provider = $2 AND user_id = $3", [schoolId, provider, user.id])) return problem("other-account");
    if (user.has_password) return { kind: "password" as const };
    await link(t, provider, user, who.subject, v.address);
    // A setup link that is still out there has done its job.
    await t.run("UPDATE invitations SET revoked_at = $3 WHERE school_id = $1 AND user_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL", [schoolId, user.id, Date.now()]);
    return afterFirstProof(t, user, schoolName, provider, v);
  });
}

/** Step 1 of signing in: where to send the browser. */
export async function startSignIn(db: Db, provider: Provider, code: string) {
  const at = google();
  const school = await findSchoolByCode(db, code);
  const c = school && !school.is_demo ? await inSchool(db, school.id, (t) => connectionOf(t, provider)) : null;
  if (!at || !providerReady(provider) || !school || !c?.settings.signIn) throw new HttpError(409, `This school doesn't use sign-in with ${PROVIDER_NAME[provider]} right now.`);
  // On a shared computer Google would otherwise quietly use whoever was there before.
  return startFlow(at, { provider, why: "sign-in", schoolId: school.id, schoolCode: school.code }, { scope: "openid email profile", prompt: "select_account" });
}

const go = (path: string, cookies: string[]) => {
  const res = new Response(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
};

/**
 * The browser comes back from Google. Always answers with a page of our own,
 * never with an address or a text from the request.
 */
export async function callback(req: Request, db: Db, provider: Provider): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const done = noteCookie(req, FLOW_COOKIE, "", 0);
  const flow = readFlow(provider, readCookie(req, FLOW_COOKIE), q.get("state"));
  if (!flow) return go(`/app?problem=expired&with=${provider}`, [done]);
  const connecting = flow.why === "connect";
  const back = (problem: string | null) => go(connecting ? `/app?connection=${problem ?? "ok"}&with=${provider}#preferences` : `/app?school=${encodeURIComponent(flow.schoolCode)}&problem=${problem}&with=${provider}`, [done]);
  const code = q.get("code");
  if (!code) return back(q.get("error") === "access_denied" ? "cancelled" : "unavailable");
  try {
    if (connecting) return back(await finishConnect(db, await currentSession(req), flow, code));
    const at = google()!;
    const claims = await readIdToken(at, (await exchangeCode(at, flow, code)).id_token, flow.nonce);
    if (typeof claims.email !== "string" || claims.email_verified !== true) return back("no-account");
    const who: Person = { subject: claims.sub, email: claims.email.toLowerCase(), domain: typeof claims.hd === "string" ? claims.hd.toLowerCase() : undefined };
    const school = await findSchoolByCode(db, flow.schoolCode);
    if (school?.id !== flow.schoolId) return back("off");
    const r = await enter(db, provider, school.id, school.name, who, visitor(req));
    if (r.kind === "problem") return back(r.code);
    if (r.kind === "password") {
      const note: LinkNote = { ...who, provider, schoolId: school.id, schoolCode: school.code, until: Date.now() + FLOW_MINUTES * 60_000 };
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
