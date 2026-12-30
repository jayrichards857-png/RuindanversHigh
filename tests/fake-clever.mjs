// A stand-in for Clever, for tests only: the sign-in page, tokens, and the
// lists of schools, people and classes, as Clever's documentation describes
// them (dev.clever.com, December 2026). It checks what HallTempo sends as
// strictly as Clever would. It shows that our side follows the rules. It does
// not prove that the real Clever agrees: that takes real credentials
// (docs/clever.md).
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";

export const CLIENT = { id: "test-clever-client", secret: "test-clever-secret" };
const random = () => randomBytes(18).toString("base64url");
const BASIC = `Basic ${Buffer.from(`${CLIENT.id}:${CLIENT.secret}`).toString("base64")}`;

export async function fakeClever(port = 0) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map();
  const people = new Map(); // access token → user id
  const c = {
    /** Who is at the keyboard: the id of one of `users`. */
    account: null,
    /** What the next answers do differently: { deny, me, idToken, owner, next, foreign } */
    odd: {},
    /** Districts that share their data with HallTempo: id → key. */
    districts: new Map(),
    schools: [],
    users: [],
    sections: [],
    /** Status codes to answer list requests with first, e.g. [429, 503]. */
    trouble: [],
    pageSize: 1000,
    requests: [],
    /** The person clicked "Log in": the address to go back to. */
    agree(authUrl) {
      const q = new URL(authUrl).searchParams;
      if (q.get("client_id") !== CLIENT.id || q.get("response_type") !== "code" || !q.get("redirect_uri")) throw new Error("invalid_request");
      const back = new URL(q.get("redirect_uri"));
      if (q.has("state")) back.searchParams.set("state", q.get("state"));
      if (c.odd.deny) back.searchParams.set("error", "access_denied");
      else {
        const code = random();
        codes.set(code, { redirect: q.get("redirect_uri"), nonce: q.get("nonce"), id: c.account });
        back.searchParams.set("code", code);
        back.searchParams.set("scope", "read:user_id");
      }
      return back.href;
    },
    /** The person clicked HallTempo on Clever's own page: no state at all. */
    portal(redirect) {
      const code = random();
      codes.set(code, { redirect, id: c.account });
      return `${redirect}?code=${code}&scope=read%3Auser_id`;
    },
  };
  const idToken = (id, nonce) => {
    const now = Math.floor(Date.now() / 1000);
    const u = c.users.find((x) => x.id === id);
    const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const head = `${b({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b({ iss: c.url, aud: CLIENT.id, sub: id, multi_role_user_id: id, district: u.district, email: u.email, email_verified: false, nonce, iat: now, exp: now + 3600, ...c.odd.idToken })}`;
    return `${head}.${sign("RSA-SHA256", Buffer.from(head), privateKey).toString("base64url")}`;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, c.url);
    const send = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    // Clever answers with a web page when a key doesn't fit the address, and with nothing when it is busy.
    const html = (status) => res.writeHead(status, { "content-type": "text/html" }).end("<!doctype html><title>Not found</title>");
    let text = "";
    for await (const part of req) text += part;
    const auth = req.headers.authorization ?? "";
    c.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), form: Object.fromEntries(new URLSearchParams(text)), auth });
    if (url.pathname === "/oauth/authorize") return res.writeHead(302, { location: c.agree(url.href) }).end();
    if (url.pathname === "/oauth/certs") return send(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" }] });
    if (url.pathname === "/oauth/tokens") {
      if (auth !== BASIC) return send(401, { error: "unauthorized" });
      if (req.method === "GET") {
        const id = url.searchParams.get("district");
        const key = c.districts.get(id);
        return send(200, { data: key ? [{ id: random(), created: "2026-08-01T00:00:00.000Z", owner: { type: "district", id }, access_token: key, scopes: ["read:students"], ...c.odd.owner }] : [], links: [{ rel: "self", uri: req.url }] });
      }
      const form = new URLSearchParams(text);
      const code = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      if (form.get("grant_type") !== "authorization_code" || !code || code.redirect !== form.get("redirect_uri")) return send(400, { error: "invalid_grant", error_description: "invalid code" });
      const token = `il${random()}`;
      people.set(token, code.id);
      return send(200, { access_token: token, token_type: "bearer", ...(c.odd.idToken ? { id_token: idToken(code.id, code.nonce) } : {}) });
    }
    if (!url.pathname.startsWith("/v3.0/")) return html(404);
    const key = auth.replace("Bearer ", "");
    const me = c.users.find((u) => u.id === people.get(key));
    if (me) {
      // Someone's own key: only who they are.
      if (url.pathname === "/v3.0/me") return send(200, { type: "user", data: { id: me.id, district: me.district, type: "user", authorized_by: "district", ...c.odd.me }, links: [{ rel: "canonical", uri: `/v3.0/users/${me.id}` }] });
      if (url.pathname === `/v3.0/users/${me.id}`) return send(200, { data: me, links: [] });
      return html(404);
    }
    const district = [...c.districts].find(([, k]) => k === key)?.[0];
    if (!district) return send(401, { error: "invalid token" });
    const trouble = c.trouble.shift();
    if (trouble) return res.writeHead(trouble).end();
    const limit = Math.min(c.pageSize, Number(url.searchParams.get("limit") ?? 100));
    if (Number(url.searchParams.get("limit")) > 10_000) return res.writeHead(413).end();
    const role = url.searchParams.get("role");
    const [, , kind, school, what] = url.pathname.split("/");
    let list;
    if (kind === "schools" && !school) list = c.schools;
    else if (kind === "schools" && c.schools.some((s) => s.id === school && s.district === district)) {
      const at = (r) => r && (r.school === school || (r.schools ?? []).includes(school));
      if (what === "users") list = c.users.filter((u) => Object.entries(u.roles).some(([k, r]) => (!role || k === role) && at(r)));
      if (what === "sections") list = c.sections.filter((s) => s.school === school);
    }
    if (!list) return html(404);
    list = list.filter((x) => x.district === district || c.odd.foreign).sort((a, b) => (a.id < b.id ? -1 : 1));
    const after = url.searchParams.get("starting_after");
    const rest = after ? list.filter((x) => x.id > after) : list;
    const page = rest.slice(0, limit);
    const next = new URLSearchParams({ ...(role ? { role } : {}), limit: String(limit), starting_after: page.at(-1)?.id ?? "" });
    const links = [{ rel: "self", uri: req.url }, ...(rest.length > limit ? [{ rel: "next", uri: c.odd.next ?? `${url.pathname}?${next}` }] : [])];
    return send(200, { data: page.map((data) => ({ data, uri: `/v3.0/${kind}/${data.id}` })), links });
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  c.url = `http://127.0.0.1:${server.address().port}`;
  c.close = () => new Promise((ok) => (server.close(ok), server.closeAllConnections()));
  return c;
}
