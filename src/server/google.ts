/**
 * Everything RealPass asks Google. Two separate things:
 *
 *   - Who is this? (sign-in: name, email and a lasting id)
 *   - Who is at this school? (a read-only list, only if an administrator
 *     connects it with a Google Workspace administrator's account)
 *
 * RealPass can't change anything at Google. How to get GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET: docs/google.md.
 */
import type { FolderChoice } from "@/lib/providers";
import { publicUrl } from "./mail";
import { ProviderError, callProvider, type Endpoints, type Tokens } from "./oidc";
import type { RosterPerson } from "./roster";

export const PEOPLE_SCOPE = "https://www.googleapis.com/auth/admin.directory.user.readonly";

/**
 * A stand-in for Google on this computer, for the tests (tests/fake-google.mjs).
 * Any address that isn't this computer is ignored, so real sign-ins can't be
 * sent anywhere else by a wrong setting.
 */
export function standIn(value: string | undefined): string | null {
  return value && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(value) ? value : null;
}
/** Also ignored on any server that people reach by a real address. */
const fake = () => (/^http:\/\/localhost(:\d+)?$/.test(publicUrl()) ? standIn(process.env.REALPASS_TEST_GOOGLE) : null);
export const googleIsStandIn = () => fake() !== null;

/** From https://accounts.google.com/.well-known/openid-configuration */
export function google(): Endpoints | null {
  const [clientId, clientSecret] = [process.env.GOOGLE_CLIENT_ID?.trim(), process.env.GOOGLE_CLIENT_SECRET?.trim()];
  if (!clientId || !clientSecret) return null;
  const f = fake();
  return {
    authorize: f ? `${f}/auth` : "https://accounts.google.com/o/oauth2/v2/auth",
    token: f ? `${f}/token` : "https://oauth2.googleapis.com/token",
    jwks: f ? `${f}/keys` : "https://www.googleapis.com/oauth2/v3/certs",
    issuers: f ? [f] : ["https://accounts.google.com", "accounts.google.com"],
    clientId,
    clientSecret,
  };
}

/** Takes back the access. Google then forgets the whole permission, not only this token. */
export async function revokeGoogle(token: string): Promise<boolean> {
  const f = fake();
  // Not callProvider(): a good answer here may be empty.
  return fetch(f ? `${f}/revoke` : "https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), redirect: "error", signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
}

/** The school's permission stopped working. An administrator has to connect again. */
export class ConnectionLost extends Error {}

async function accessToken(at: Endpoints, refresh: string): Promise<string> {
  const { status, data } = await callProvider<Tokens>("refresh", at.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: at.clientId, client_secret: at.clientSecret }),
  });
  if (data.error === "invalid_grant") throw new ConnectionLost("Google no longer lets RealPass see your list of people. This happens when access was taken back at Google, or the Google account that allowed it was changed. Connect again.");
  if (status !== 200 || !data.access_token) throw new ProviderError("unavailable", `refresh: ${String(data.error).slice(0, 60)}`);
  return data.access_token;
}

export interface GooglePerson {
  id: string;
  email: string;
  first: string;
  last: string;
  folder: string;
}
interface UserPage {
  users?: { id?: string; primaryEmail?: string; name?: { givenName?: string; familyName?: string }; suspended?: boolean; archived?: boolean; orgUnitPath?: string }[];
  nextPageToken?: string;
  error?: { code?: number; status?: string; errors?: { reason?: string }[] };
}

const PEOPLE_MAX = 20_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inFolder = (path: string, folder: string) => folder === "/" || path === folder || path.startsWith(`${folder}/`);

/**
 * Everyone with a working account in this folder and the ones below it.
 * Suspended and archived accounts are left out: Google doesn't let them in,
 * so RealPass doesn't either. All pages or an error, never half a list:
 * people missing from the list would look as if they had left.
 */
export async function googlePeople(at: Endpoints, token: { refresh: string } | { access: string }, folder = "/", max = PEOPLE_MAX): Promise<GooglePerson[]> {
  const access = "access" in token ? token.access : await accessToken(at, token.refresh);
  const people: GooglePerson[] = [];
  const url = new URL(`${fake() ?? "https://admin.googleapis.com"}/admin/directory/v1/users`);
  url.searchParams.set("customer", "my_customer");
  url.searchParams.set("maxResults", String(Math.min(500, max)));
  url.searchParams.set("projection", "basic");
  url.searchParams.set("fields", "nextPageToken,users(id,primaryEmail,name(givenName,familyName),suspended,archived,orgUnitPath)");
  if (folder !== "/") url.searchParams.set("query", `orgUnitPath='${folder.replace(/[\\']/g, "\\$&")}'`);
  let seen = 0;
  for (let next: string | undefined = ""; next !== undefined; ) {
    if (next) url.searchParams.set("pageToken", next);
    let page: UserPage = {};
    for (let i = 0; ; i++) {
      const r = await callProvider<UserPage>("people", url.href, { headers: { authorization: `Bearer ${access}` } });
      page = r.data;
      if (r.status === 200) break;
      const slow = r.status === 429 || (r.status === 403 && /rateLimit|quota/i.test(page.error?.errors?.[0]?.reason ?? ""));
      if (slow && i < 4) {
        await wait(2 ** i * 500 + Math.random() * 300);
        continue;
      }
      if (r.status === 401 || (r.status === 403 && !slow)) throw new ConnectionLost("The Google account that connected your school can't see the list of people any more. Connect again with a Google Workspace administrator's account.");
      throw new ProviderError("unavailable", `people: status ${r.status}`);
    }
    for (const u of page.users ?? []) {
      seen++;
      if (!u.id || !u.primaryEmail || u.suspended || u.archived || !inFolder(u.orgUnitPath ?? "/", folder)) continue;
      people.push({ id: u.id, email: u.primaryEmail.toLowerCase(), first: u.name?.givenName ?? "", last: u.name?.familyName ?? "", folder: u.orgUnitPath ?? "/" });
    }
    next = page.nextPageToken || undefined;
    if (max < 500) break; // only a test whether it works
    if (seen > PEOPLE_MAX) throw new ConnectionLost(`There are more than ${PEOPLE_MAX.toLocaleString("en-US")} people in this Google Workspace. Choose your school's own folder under “Only this folder”.`);
  }
  return people;
}

/** Folders that contain people, with how many are directly in each. */
export function foldersOf(people: GooglePerson[]): { path: string; people: number }[] {
  const n = new Map<string, number>();
  for (const p of people) n.set(p.folder, (n.get(p.folder) ?? 0) + 1);
  return [...n].map(([path, count]) => ({ path, people: count })).sort((a, b) => a.path.localeCompare(b.path));
}

/** The people in folders the administrator chose something for. */
export function asRoster(people: GooglePerson[], folders: Record<string, FolderChoice>): RosterPerson[] {
  return people.flatMap((p) => {
    const choice = Object.hasOwn(folders, p.folder) ? folders[p.folder] : undefined;
    if (!choice) return [];
    const base = { firstName: p.first, lastName: p.last, email: p.email, subject: p.id };
    return [choice === "teacher" || choice === "monitor" ? { ...base, role: choice } : { ...base, role: "student" as const, grade: Number(choice) }];
  });
}
