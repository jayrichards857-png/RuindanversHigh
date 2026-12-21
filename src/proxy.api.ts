/**
 * Runs before every page: gives the response its own Content-Security-Policy
 * with a one-time random nonce. Next.js reads the nonce from the request's
 * copy of the header and puts it on its own scripts.
 *
 * This is not where sign-in or permissions are checked. The API does that, on
 * every request (src/server).
 *
 * The file is named proxy.api.ts so the static export leaves it out, like the
 * route.api.ts files (see pageExtensions in next.config.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { originOf, pageCsp } from "@/server/security-headers";

export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const csp = pageCsp(nonce, { dev: process.env.NODE_ENV === "development", connectTo: originOf(process.env.NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT) });
  const headers = new Headers(req.headers);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = {
  // Everything except the API (it has its own policy in next.config.ts) and files that never change.
  matcher: ["/((?!api/|_next/static/).*)"],
};
