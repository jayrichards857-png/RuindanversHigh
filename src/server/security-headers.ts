/**
 * Security headers, in one place. next.config.ts sends HEADERS with every
 * response; src/proxy.api.ts adds the Content-Security-Policy to pages,
 * because that one needs a new random value each time.
 *
 * These are instructions to the browser. They limit what an attacker can do
 * if a mistake elsewhere lets them put something into a page. They do not
 * replace the checks on the server.
 *
 * The offline preview (static export) has no server, so it has none of these.
 */

/** Sent with every response. */
export const HEADERS: Record<string, string> = {
  // Use only HTTPS for this site for the next year. Browsers ignore this over plain http, so local development still works.
  // No includeSubDomains: that would also force HTTPS on other sites under the same domain, which is the school's decision.
  "Strict-Transport-Security": "max-age=31536000",
  // Never guess a file's type: a file sent as text is not run as a script.
  "X-Content-Type-Options": "nosniff",
  // No other site may show HallTempo inside a frame and trick people into clicking (clickjacking). Older browsers; frame-ancestors covers the rest.
  "X-Frame-Options": "DENY",
  // Links to other sites do not tell them which HallTempo page someone came from.
  "Referrer-Policy": "same-origin",
  // HallTempo never uses these. Its camera data comes from the server, never from the device someone is using.
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), display-capture=()",
  // Windows opened from or by other sites cannot reach into this one.
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** For API answers: they are data, so nothing in them may ever load or run. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * For pages. Scripts must be files from this site, or carry this response's
 * one-time nonce. A script injected into a page doesn't know the nonce, and
 * no script can be loaded from another site.
 *
 * 'strict-dynamic' is left out on purpose: it lets a running script load more
 * scripts from anywhere, which HallTempo never needs. If the site ever serves
 * files that people upload, revisit 'self' here: such a file must not count
 * as one of our scripts.
 *
 * `connectTo` is one extra address pages may send data to: the website's
 * request-a-demo form, when an endpoint is configured.
 */
export function pageCsp(nonce: string, opts: { dev?: boolean; connectTo?: string } = {}): string {
  return Object.entries({
    "default-src": "'self'",
    // React's development tools need eval; production does not.
    "script-src": `'self' 'nonce-${nonce}'${opts.dev ? " 'unsafe-eval'" : ""}`,
    // Bar widths and chart colors are style attributes on elements, which cannot carry a nonce.
    // Browsers that know the two rules below use them: attributes are allowed, injected <style> blocks are not.
    "style-src": "'self' 'unsafe-inline'",
    "style-src-elem": opts.dev ? "'self' 'unsafe-inline'" : `'self' 'nonce-${nonce}'`,
    "style-src-attr": "'unsafe-inline'",
    "img-src": "'self' data:",
    "font-src": "'self'",
    "connect-src": ["'self'", opts.connectTo, opts.dev && "ws:"].filter(Boolean).join(" "),
    "object-src": "'none'",
    "frame-src": "'none'",
    "base-uri": "'none'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
  })
    .map(([k, v]) => `${k} ${v}`)
    .join("; ");
}

/** "https://crm.example/forms/1" → "https://crm.example". Anything else → undefined. */
export function originOf(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}
