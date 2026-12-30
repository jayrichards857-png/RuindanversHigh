// A stand-in for Google, for tests only: the sign-in page, tokens, signing
// keys and the list of people, as Google's documentation describes them. It
// checks what HallTempo sends as strictly as Google would. It shows that our
// side follows the rules. It does not prove that the real Google agrees: that
// takes real credentials (docs/google.md).
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";

export const CLIENT = { id: "test-client.apps.googleusercontent.com", secret: "test-client-secret" };
const PEOPLE_SCOPE = "https://www.googleapis.com/auth/admin.directory.user.readonly";
const random = () => randomBytes(18).toString("base64url");

export async function fakeGoogle(port = 0) {
  const pair = () => ({ kid: random(), ...generateKeyPairSync("rsa", { modulusLength: 2048 }) });
  let key = pair();
  const codes = new Map();
  const access = new Map();
  const refresh = new Map();
  const g = {
    /** Who is at the keyboard: {sub, email, hd, admin}. */
    account: null,
    /** What the next sign-in does differently: { deny, untick, claims, badSignature, alg, noRefresh } */
    odd: {},
    /** The Google Workspace: {id, primaryEmail, name:{givenName,familyName}, orgUnitPath, suspended, archived} */
    users: [],
    /** Status codes to answer list requests with first, e.g. [429, 503]. */
    trouble: [],
    pageSize: 500,
    revoked: [],
    requests: [],
    newKey: () => void (key = pair()),
    /** What the browser gets when the person agrees: the address to go back to. */
    agree(authUrl) {
      const u = new URL(authUrl);
      const q = u.searchParams;
      const back = new URL(q.get("redirect_uri"));
      if (q.get("client_id") !== CLIENT.id || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) throw new Error("invalid_request");
      back.searchParams.set("state", q.get("state"));
      if (g.odd.deny) back.searchParams.set("error", "access_denied");
      else {
        const code = random();
        const scopes = q.get("scope").split(" ").filter((s) => !(g.odd.untick && s === PEOPLE_SCOPE));
        codes.set(code, { q, account: g.account, scopes, odd: g.odd });
        back.searchParams.set("code", code);
      }
      return back.href;
    },
    /** The administrator takes access back at Google. */
    takeBack: () => refresh.clear(),
  };
  const idToken = (account, nonce, odd) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: g.url, aud: CLIENT.id, sub: account.sub, email: account.email, email_verified: true, ...(account.hd ? { hd: account.hd } : {}), nonce, iat: now, exp: now + 3600, ...odd.claims };
    const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const head = `${b({ alg: odd.alg ?? "RS256", kid: key.kid, typ: "JWT" })}.${b(claims)}`;
    if (odd.alg === "none") return `${head}.`;
    return `${head}.${sign("RSA-SHA256", Buffer.from(odd.badSignature ? `${head}x` : head), key.privateKey).toString("base64url")}`;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, g.url);
    const send = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    let text = "";
    for await (const c of req) text += c;
    const form = new URLSearchParams(text);
    g.requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), form: Object.fromEntries(form) });
    if (url.pathname === "/auth") return res.writeHead(302, { location: g.agree(url.href) }).end();
    if (url.pathname === "/keys") return send(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: key.kid, use: "sig", alg: "RS256" }] });
    if (url.pathname === "/revoke") {
      const t = form.get("token");
      if (!refresh.has(t)) return send(400, { error: "invalid_token" });
      refresh.delete(t);
      g.revoked.push(t);
      return send(200, {});
    }
    if (url.pathname === "/token") {
      if (form.get("client_id") !== CLIENT.id || form.get("client_secret") !== CLIENT.secret) return send(401, { error: "invalid_client" });
      if (form.get("grant_type") === "refresh_token") {
        const r = refresh.get(form.get("refresh_token"));
        if (!r) return send(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        const a = random();
        access.set(a, r);
        return send(200, { access_token: a, expires_in: 3599, scope: r.scopes.join(" "), token_type: "Bearer" });
      }
      const c = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!c || c.q.get("redirect_uri") !== form.get("redirect_uri") || c.q.get("code_challenge") !== challenge) return send(400, { error: "invalid_grant" });
      const a = random();
      access.set(a, c);
      const out = { access_token: a, expires_in: 3599, scope: c.scopes.join(" "), token_type: "Bearer", id_token: idToken(c.account, c.q.get("nonce"), c.odd) };
      if (c.q.get("access_type") === "offline" && !c.odd.noRefresh) refresh.set((out.refresh_token = `1//${random()}`), c);
      return send(200, out);
    }
    if (url.pathname === "/admin/directory/v1/users") {
      const who = access.get((req.headers.authorization ?? "").replace("Bearer ", ""));
      if (!who) return send(401, { error: { code: 401, status: "UNAUTHENTICATED" } });
      const trouble = g.trouble.shift();
      if (trouble) return send(trouble, { error: { code: trouble, errors: [{ reason: "rateLimitExceeded" }] } });
      if (!who.scopes.includes(PEOPLE_SCOPE) || !who.account.admin) return send(403, { error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "forbidden" }] } });
      if (url.searchParams.get("customer") !== "my_customer") return send(400, { error: { code: 400 } });
      const folder = /^orgUnitPath='(.*)'$/.exec(url.searchParams.get("query") ?? "")?.[1].replace(/\\(.)/g, "$1");
      const all = g.users.filter((u) => !folder || u.orgUnitPath === folder || u.orgUnitPath.startsWith(`${folder}/`));
      const from = Number(url.searchParams.get("pageToken") ?? 0);
      const size = Math.min(g.pageSize, Number(url.searchParams.get("maxResults") ?? 100));
      const more = from + size < all.length;
      return send(200, { kind: "admin#directory#users", users: all.slice(from, from + size), ...(more ? { nextPageToken: String(from + size) } : {}) });
    }
    send(404, { error: "not_found" });
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  g.url = `http://127.0.0.1:${server.address().port}`;
  g.close = () => new Promise((ok) => (server.close(ok), server.closeAllConnections()));
  return g;
}
