/**
 * Request helpers shared by the API routes: JSON responses, error mapping,
 * session cookies and cross-site request protection.
 */
import { ValidationError } from "@/lib/commands";
import { SESSION_COOKIE, readSession, type Session } from "./auth";
import { getDb, isBusy } from "./db";
import { StaleSaveError } from "./repo";
import { BROWSER_COOKIE, BROWSER_DAYS, LimitError } from "./limits";
import { HttpError } from "./errors";

const MAX_BODY = 64 * 1024;

export function json(data: unknown, status = 200, headers: Record<string, string> = {}, cookies: string[] = []) {
  const res = new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}

export function errorResponse(e: unknown) {
  if (e instanceof LimitError) return json({ error: e.message }, e.status, { "retry-after": String(e.retryAfter) });
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof ValidationError) return json({ error: e.message }, 400);
  if (e instanceof StaleSaveError) return json({ error: e.message }, 409);
  if (isBusy(e)) return json({ error: "The server is busy. Please try again in a moment." }, 503, { "retry-after": "2" });
  if (e instanceof SyntaxError) return json({ error: "Request body is not valid JSON." }, 400);
  console.error("[realpass] unexpected error", e);
  return json({ error: "Something went wrong on the server. Please try again." }, 500);
}

/** Wraps a handler so thrown HttpError/ValidationError become JSON responses. */
export function handle(fn: (req: Request) => Response | Promise<Response>) {
  return async (req: Request) => {
    try {
      return await fn(req);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k !== name) continue;
    try {
      return decodeURIComponent(v.join("="));
    } catch {
      return null; // damaged: treat it as no cookie
    }
  }
  return null;
}

/**
 * "Secure" tells the browser to send a cookie over HTTPS only. Always on in
 * production, whether or not the hosting proxy reports HTTPS correctly. The
 * one exception is testing a production build on this computer (localhost).
 */
function secure(req: Request): string {
  if (req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:") return "; Secure";
  if (process.env.NODE_ENV !== "production") return "";
  if (process.env.REALPASS_PUBLIC_URL?.startsWith("https:")) return "; Secure";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ? "" : "; Secure";
}

export function sessionCookie(req: Request, token: string, expiresAt: number) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req)}`;
}

/** Marks this browser as one the account has used (see limits.ts). It does not sign anyone in. */
export function browserCookie(req: Request, token: string) {
  return `${BROWSER_COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${BROWSER_DAYS * 86_400}${secure(req)}`;
}

export function clearCookie(req: Request) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req)}`;
}

export async function currentSession(req: Request): Promise<Session | null> {
  const s = await readSession(getDb(), readCookie(req, SESSION_COOKIE));
  return s?.demo && !demoEnabled() ? null : s;
}

export async function requireSession(req: Request): Promise<Session> {
  const s = await currentSession(req);
  if (!s) throw new HttpError(401, "Please sign in again.");
  return s;
}

/**
 * State-changing requests must come from this site: they carry a custom
 * header (which a cross-site form cannot send without a CORS preflight that
 * we never approve) and, when the browser sends an Origin, it must match.
 */
export function checkSameSite(req: Request) {
  if (req.headers.get("x-realpass") !== "1") throw new HttpError(403, "Missing request header.");
  const origin = req.headers.get("origin");
  if (origin) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      /* invalid origin */
    }
    if (!host || originHost !== host) throw new HttpError(403, "Cross-site request refused.");
  }
}

export async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) throw new HttpError(413, "Request is too large.");
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Request is too large.");
  // PostgreSQL can't store the NUL character or half of an emoji, so they never get past here.
  return text ? JSON.parse(text, (_, v: unknown) => (typeof v === "string" ? v.toWellFormed().replaceAll("\0", "") : v)) : {};
}

/**
 * The address a request came from. Each proxy adds the address it saw to the
 * END of X-Forwarded-For, so only the last entries, written by our own
 * proxies, can be trusted. Anything before them was sent by the client.
 *
 * REALPASS_TRUSTED_PROXIES says how many proxies are in front of the app
 * (default 1). If it is wrong, address limits get weaker or too broad, but
 * the per-account limit still holds.
 */
export function clientAddress(req: Request): string {
  const hops = Math.max(1, Math.floor(Number(process.env.REALPASS_TRUSTED_PROXIES) || 1));
  const list = (req.headers.get("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const raw = list[Math.max(0, list.length - hops)];
  if (!raw) return "unknown";
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/i.exec(raw);
  if (v4) return v4[1];
  // One IPv6 customer controls a whole /64, so count that as one address.
  const v6 = raw.replace(/^\[|\](:\d+)?$/g, "").toLowerCase();
  const [head, tail] = v6.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`.slice(0, 60);
}

/**
 * Demo schools let anyone in without a password, so a production server only
 * has them when REALPASS_DEMO_SCHOOLS=on says so. In development they are on.
 */
export function demoEnabled(): boolean {
  const v = process.env.REALPASS_DEMO_SCHOOLS?.trim().toLowerCase();
  return v ? v === "on" : process.env.NODE_ENV !== "production";
}
