/**
 * Request helpers shared by the API routes: JSON responses, error mapping,
 * session cookies and cross-site request protection.
 */
import { ValidationError } from "@/lib/commands";
import { SESSION_COOKIE, readSession, type Session } from "./auth";
import { getDb, isBusy } from "./db";
import { StaleSaveError } from "./repo";
import { HttpError } from "./schools";

const MAX_BODY = 64 * 1024;

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}

export function errorResponse(e: unknown) {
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
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function isHttps(req: Request) {
  return req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:";
}

export function sessionCookie(req: Request, token: string, expiresAt: number) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
}

export function clearCookie(req: Request) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? "; Secure" : ""}`;
}

export function currentSession(req: Request): Session | null {
  return readSession(getDb(), readCookie(req, SESSION_COOKIE));
}

export function requireSession(req: Request): Session {
  const s = currentSession(req);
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
  return text ? JSON.parse(text) : {};
}

export function clientKey(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

/** Demo schools are on unless REALPASS_DEMO_SCHOOLS=off (recommended for a real pilot server). */
export const demoEnabled = () => (process.env.REALPASS_DEMO_SCHOOLS ?? "on").toLowerCase() !== "off";
