/**
 * "Sign in with ..." the standard way (OpenID Connect), shared by Google and
 * Clever:
 *
 *   1. startFlow() makes three random values and the address to send the
 *      browser to. The values wait in an encrypted cookie.
 *   2. The person signs in at Google or Clever, which sends the browser back
 *      with a one-time code.
 *   3. finishFlow() checks that the same browser came back, and swaps the code
 *      for a signed statement of who it is, directly with the provider.
 *
 * The three values: `state` proves the answer belongs to a sign-in this
 * browser started, `nonce` ties the signed statement to it, and `verifier`
 * (PKCE) makes a stolen code useless. Clever doesn't offer PKCE, so there a
 * stolen code is only stopped by lasting one minute and working once.
 */
import { createHash, createPublicKey, timingSafeEqual, verify, type JsonWebKey } from "node:crypto";
import type { Provider } from "@/lib/providers";
import { newToken } from "./auth";
import { log } from "./log";
import { publicUrl } from "./mail";
import { decryptSecret, encryptSecret } from "./secrets";

export const FLOW_COOKIE = "rp_flow";
export const FLOW_MINUTES = 10;

/** Why the browser was sent away. Kept in the cookie, never in the address. */
export interface Flow {
  provider: Provider;
  /** portal: started from Clever's own page, so the school isn't known yet ("" below). */
  why: "sign-in" | "connect" | "portal";
  schoolId: string;
  schoolCode: string;
  /** connect: the administrator who started it, and whether to read the list of people too. */
  userId?: string;
  people?: boolean;
}
interface Sealed extends Flow {
  state: string;
  nonce: string;
  verifier: string;
  until: number;
}

/** Something at the provider didn't work. The code becomes a sentence in lib/providers.ts. */
export class ProviderError extends Error {
  code: "cancelled" | "expired" | "unavailable";
  /** The provider's answer, if there was one. */
  status?: number;
  constructor(code: ProviderError["code"], detail: string, status?: number) {
    super(detail);
    this.code = code;
    this.status = status;
  }
}

/** The school's permission stopped working. An administrator has to do something; the text says what. */
export class ConnectionLost extends Error {}

export interface Endpoints {
  authorize: string;
  token: string;
  jwks: string;
  issuers: string[];
  clientId: string;
  clientSecret: string;
  /** How the provider wants to be spoken to: Google with PKCE, Clever with the id and secret in a header (HTTP Basic). */
  style: "pkce" | "basic";
}

/**
 * A stand-in for a provider on this computer, for the tests (tests/fake-*.mjs).
 * Any address that isn't this computer is ignored, so real sign-ins can't be
 * sent anywhere else by a wrong setting.
 */
export function standIn(value: string | undefined): string | null {
  return value && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(value) ? value : null;
}
/** Also ignored on any server that people reach by a real address. */
export const standInFor = (value: string | undefined) => (/^http:\/\/localhost(:\d+)?$/.test(publicUrl()) ? standIn(value) : null);

export const callbackUrl = (p: Provider) => `${publicUrl()}/api/auth/${p}/callback`;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** A sealed note in a cookie: the browser keeps it but can't read or change it. */
export const seal = (what: string, value: object) => encryptSecret(JSON.stringify(value), `cookie:${what}`);
export function unseal<T extends { until: number }>(what: string, value: string | null): T | null {
  try {
    const v = value ? (JSON.parse(decryptSecret(value, `cookie:${what}`)) as T) : null;
    return v && v.until > Date.now() ? v : null;
  } catch {
    return null; // changed, or made with an older key
  }
}

export function startFlow(at: Endpoints, flow: Flow, params: Record<string, string>): { url: string; cookie: string } {
  const sealed: Sealed = { ...flow, state: newToken(), nonce: newToken(), verifier: newToken(), until: Date.now() + FLOW_MINUTES * 60_000 };
  const url = new URL(at.authorize);
  const all = { client_id: at.clientId, redirect_uri: callbackUrl(flow.provider), response_type: "code", state: sealed.state, nonce: sealed.nonce, ...(at.style === "pkce" ? { code_challenge: createHash("sha256").update(sealed.verifier).digest("base64url"), code_challenge_method: "S256" } : {}), ...params };
  for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
  return { url: url.href, cookie: seal("flow", sealed) };
}

/** The sign-in this browser started, or null. Nothing in the address is trusted before this. */
export function readFlow(provider: Provider, cookie: string | null, state: string | null): Sealed | null {
  const f = unseal<Sealed>("flow", cookie);
  return f && f.provider === provider && state && same(state, f.state) ? f : null;
}

/** Every call to a provider goes through here: a time limit, no redirects, and errors without anything secret in them. */
export async function callProvider<T>(what: string, url: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ProviderError("unavailable", `${what}: ${e instanceof Error ? e.name : "failed"}`);
  }
  const data = (await res.json().catch(() => null)) as T | null;
  if (!data || res.status >= 500) throw new ProviderError("unavailable", `${what}: status ${res.status}`, res.status);
  return { status: res.status, data };
}

export interface Tokens {
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeCode(at: Endpoints, flow: Sealed, code: string): Promise<Tokens> {
  const { status, data } = await callProvider<Tokens>("token", at.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(at.style === "basic" ? { authorization: `Basic ${Buffer.from(`${at.clientId}:${at.clientSecret}`).toString("base64")}` } : {}) },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(flow.provider), ...(at.style === "pkce" ? { client_id: at.clientId, client_secret: at.clientSecret, code_verifier: flow.verifier } : {}) }),
  });
  if (status !== 200) {
    // An old or used code is the person's to retry. Anything else is our setup, and worth a line in the log.
    const old = /invalid.?grant/i.test(`${data.error} ${data.error_description}`);
    if (!old) log.error("a sign-in provider refused this server", new Error(String(data.error).slice(0, 60)), { provider: flow.provider });
    throw new ProviderError(old ? "expired" : "unavailable", `token: ${String(data.error).slice(0, 60)}`);
  }
  return data;
}

/* ------------------------ The signed statement ------------------------ */

export type Claims = Record<string, unknown> & { sub: string };
type Jwk = JsonWebKey & { kid?: string };
const keys = new Map<string, { at: number; keys: Jwk[] }>();

async function keyFor(url: string, kid: unknown): Promise<Jwk | undefined> {
  const find = () => keys.get(url)?.keys.find((k) => k.kid === kid && k.kty === "RSA");
  const age = Date.now() - (keys.get(url)?.at ?? 0);
  // Providers change their keys every few days. Ask again for one we don't know, but not on every try.
  if (age > 60 * 60_000 || (!find() && age > 60_000)) {
    const { data } = await callProvider<{ keys?: Jwk[] }>("keys", url);
    if (Array.isArray(data.keys)) keys.set(url, { at: Date.now(), keys: data.keys });
  }
  return find();
}
/** For tests that change keys. */
export const forgetKeys = () => keys.clear();

/** Checks a signed statement (ID token) completely, and returns what it says. */
export async function readIdToken(at: Endpoints, token: string | undefined, nonce: string): Promise<Claims> {
  const bad = (why: string) => new ProviderError("unavailable", `id token: ${why}`);
  const parts = (token ?? "").split(".");
  if (parts.length !== 3) throw bad("missing");
  let header: Record<string, unknown>;
  let c: Record<string, unknown>;
  try {
    [header, c] = parts.slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString("utf8")));
  } catch {
    throw bad("unreadable");
  }
  if (header.alg !== "RS256") throw bad("signed in an unexpected way"); // also refuses "none"
  const key = await keyFor(at.jwks, header.kid);
  if (!key) throw bad("unknown key");
  if (!verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2], "base64url"))) throw bad("wrong signature");
  if (!at.issuers.includes(String(c.iss))) throw bad("wrong issuer");
  if (c.aud !== at.clientId) throw bad("made for another app");
  const now = Date.now() / 1000;
  if (typeof c.exp !== "number" || c.exp < now - 60 || (typeof c.iat === "number" && c.iat > now + 300)) throw bad("wrong time");
  if (typeof c.nonce !== "string" || !same(c.nonce, nonce)) throw bad("wrong nonce");
  if (typeof c.sub !== "string" || !c.sub || c.sub.length > 255) throw bad("no person");
  return c as Claims;
}
