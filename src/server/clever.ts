/**
 * Everything HallTempo asks Clever. Two separate things:
 *
 *   - Who is this? (sign-in: a lasting id, name, email and roles)
 *   - Who is at this school? (students, teachers and classes, only if the
 *     district shares them with HallTempo in Clever)
 *
 * HallTempo can't change anything at Clever. How to get CLEVER_CLIENT_ID and
 * CLEVER_CLIENT_SECRET, and what hasn't been tried yet: docs/clever.md.
 *
 * Clever sends more about a student than HallTempo needs (birthday, address,
 * and more). Only what is in CleverUser below is read. The rest is dropped
 * here and never saved or logged.
 */
import { ConnectionLost, ProviderError, callProvider, readIdToken, standInFor, type Endpoints, type Tokens } from "./oidc";
import type { RosterPerson } from "./roster";

/** 3.1 only adds fields about disabilities and the like, which HallTempo must not get. */
const VERSION = "/v3.0";
const PAGE = 1000;
const PAGES_MAX = 100;

const fake = () => standInFor(process.env.REALPASS_TEST_CLEVER);
export const cleverIsStandIn = () => fake() !== null;
const api = () => fake() ?? "https://api.clever.com";

/** From https://clever.com/.well-known/openid-configuration */
export function clever(): Endpoints | null {
  const [clientId, clientSecret] = [process.env.CLEVER_CLIENT_ID?.trim(), process.env.CLEVER_CLIENT_SECRET?.trim()];
  if (!clientId || !clientSecret) return null;
  const at = fake() ?? "https://clever.com";
  return { authorize: `${at}/oauth/authorize`, token: `${at}/oauth/tokens`, jwks: `${at}/oauth/certs`, issuers: [at], clientId, clientSecret, style: "basic" };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, fake() ? ms / 100 : ms));
const NOT_SHARED = "Clever doesn't share your school's list of people with HallTempo right now. A district administrator can check this in Clever, in the settings of the HallTempo app.";

/** One question to Clever. Tries again when it is busy, as Clever asks: after 1, 2 and 4 seconds. */
async function ask<T>(what: string, path: string, token: string): Promise<T> {
  for (let i = 0; ; i++) {
    let status: number | undefined;
    try {
      const r = await callProvider<T>(what, api() + path, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
      if (r.status === 200) return r.data;
      status = r.status;
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      status = e.status; // none: no answer at all
    }
    if (status === 401 || status === 403 || status === 404) throw new ConnectionLost(NOT_SHARED);
    if ((status !== undefined && status !== 429 && status < 500) || i === 3) throw new ProviderError("unavailable", `${what}: status ${status ?? "none"}`, status);
    await wait(2 ** i * 1000);
  }
}

/* ------------------------------ Who is this? ------------------------------ */

/** The only parts of a Clever user that HallTempo reads. */
export interface CleverUser {
  id: string;
  district: string;
  email?: string;
  name?: { first?: string; last?: string };
  roles?: {
    student?: { school?: string; schools?: string[]; grade?: string };
    teacher?: { school?: string; schools?: string[]; title?: string };
    staff?: { schools?: string[] };
    district_admin?: object;
  };
}

export interface CleverPerson {
  subject: string;
  district: string;
  /** Clever does NOT check that this address is theirs. Never enough to let someone in. */
  email: string;
  /** Every Clever school they belong to, in any role. */
  places: string[];
  /** Where they may connect HallTempo: the schools they are staff at. null = the whole district. */
  runs: string[] | null;
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,100}$/.test(v);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isId) : []);

/** After the code was swapped for a token, directly with Clever: whose token is it? */
export async function cleverWho(at: Endpoints, tokens: Tokens, nonce: string): Promise<CleverPerson> {
  if (!tokens.access_token) throw new ProviderError("unavailable", "me: no access token");
  const refused = (e: unknown): never => {
    throw e instanceof ConnectionLost ? new ProviderError("unavailable", "me: refused") : e;
  };
  const me = await ask<{ type?: string; data?: { id?: string; district?: string; authorized_by?: string } }>("me", `${VERSION}/me`, tokens.access_token).catch(refused);
  const { id, district, authorized_by: by } = me.data ?? {};
  if (me.type !== "user" || !isId(id) || !isId(district)) throw new ProviderError("unavailable", "me: not a person");
  // Only sign-ins that a school district set up, not somebody's own Clever account.
  if (by !== "district") throw new ProviderError("unavailable", "me: not allowed by a district");
  // Only there if Clever turned OpenID Connect on for this app. Then it has to agree.
  if (tokens.id_token && (await readIdToken(at, tokens.id_token, nonce)).sub !== id) throw new ProviderError("unavailable", "me: two different people");
  const u = (await ask<{ data?: CleverUser }>("user", `${VERSION}/users/${id}`, tokens.access_token).catch(refused)).data;
  if (u?.id !== id || u.district !== district) throw new ProviderError("unavailable", "user: a different person");
  const { student, teacher, staff, district_admin } = u.roles ?? {};
  const staffAt = ids(staff?.schools);
  return {
    subject: id,
    district,
    email: typeof u.email === "string" ? u.email.trim().toLowerCase() : "",
    places: [...new Set([...ids([student?.school, teacher?.school]), ...ids(student?.schools), ...ids(teacher?.schools), ...staffAt])],
    runs: district_admin ? null : staffAt,
  };
}

/* ------------------------- Who is at this school? ------------------------- */

/**
 * The key to one district's data. Asked for each time and never saved, as
 * Clever recommends. The answer must say that it belongs to this district.
 */
export async function districtToken(at: Endpoints, district: string): Promise<string> {
  const url = new URL(at.token);
  url.searchParams.set("district", district);
  const { status, data } = await callProvider<{ data?: { access_token?: string; owner?: { type?: string; id?: string } }[] }>("district token", url.href, { headers: { authorization: basic(at), accept: "application/json" } });
  if (status !== 200) throw new ProviderError("unavailable", `district token: status ${status}`, status);
  const mine = (Array.isArray(data.data) ? data.data : []).find((x) => x.owner?.type === "district" && x.owner.id === district && x.access_token);
  if (!mine) throw new ConnectionLost(NOT_SHARED);
  return mine.access_token!;
}
const basic = (at: Endpoints) => `Basic ${Buffer.from(`${at.clientId}:${at.clientSecret}`).toString("base64")}`;

interface Page<T> {
  data?: { data?: T }[];
  links?: { rel?: string; uri?: string }[];
}

/** All pages or an error, never half a list: people missing from it would look as if they had left. */
async function all<T extends { id: string; district: string }>(what: string, path: string, token: string, district: string): Promise<T[]> {
  const found = new Map<string, T>();
  const asked = new Set<string>();
  for (let next: string | undefined = `${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}`; next; ) {
    if (asked.has(next) || asked.size >= PAGES_MAX) throw new ProviderError("unavailable", `${what}: too many pages`);
    asked.add(next);
    const page: Page<T> = await ask<Page<T>>(what, next, token);
    if (!Array.isArray(page.data)) throw new ProviderError("unavailable", `${what}: not a list`);
    for (const { data: x } of page.data) {
      if (!x || !isId(x.id)) throw new ProviderError("unavailable", `${what}: a record without an id`);
      // Every record names its district. One from another district means that something is very wrong.
      if (x.district !== district) throw new ProviderError("unavailable", `${what}: a record of another district`);
      found.set(x.id, x);
    }
    next = page.data.length ? page.links?.find((l) => l.rel === "next")?.uri : undefined;
    // The key only ever goes to Clever's own list, never to an address in an answer.
    if (next !== undefined && !next.startsWith(`${VERSION}/`)) throw new ProviderError("unavailable", `${what}: a strange next page`);
  }
  return [...found.values()];
}

export interface CleverSchool {
  id: string;
  name: string;
}
export const cleverSchools = async (token: string, district: string): Promise<CleverSchool[]> =>
  (await all<{ id: string; district: string; name?: string }>("schools", `${VERSION}/schools`, token, district)).map((s) => ({ id: s.id, name: String(s.name ?? "").slice(0, 200) || "A school without a name" })).sort((a, b) => a.name.localeCompare(b.name));

interface Section {
  id: string;
  district: string;
  subject?: string;
  teacher?: string;
  students?: string[];
}

/** The students and teachers of one school. Parents and other staff are not asked for. */
export async function cleverPeople(token: string, district: string, school: string): Promise<RosterPerson[]> {
  const at = `${VERSION}/schools/${school}`;
  const [students, teachers, sections] = await Promise.all([
    all<CleverUser>("students", `${at}/users?role=student`, token, district),
    all<CleverUser>("teachers", `${at}/users?role=teacher`, token, district),
    all<Section>("classes", `${at}/sections`, token, district),
  ]);
  return asRoster(students, teachers, sections, school);
}

const GRADES_BELOW = /^(infanttoddler|preschool|prekindergarten|transitionalkindergarten|kindergarten)$/i;
/** "9" → 9. Other grades become a number HallTempo explains. undefined = not given. */
const gradeOf = (g: string | undefined) => (/^\d{1,2}$/.test(g ?? "") ? Number(g) : GRADES_BELOW.test(g ?? "") ? 0 : g && g !== "Ungraded" && g !== "Other" ? 13 : undefined);
const SUBJECT: Record<string, string> = { "english/language arts": "English", math: "Math", science: "Science", "social studies": "Social studies", language: "Languages", "technology and engineering": "Technology", "PE and health": "PE and health", "arts and music": "Arts and music" };
const HOMEROOM = "homeroom/advisory";

export function asRoster(students: CleverUser[], teachers: CleverUser[], sections: Section[], school: string): RosterPerson[] {
  const here = (r: { school?: string; schools?: string[] } | undefined) => Boolean(r) && (r!.school === school || ids(r!.schools).includes(school));
  const staff = teachers.filter((u) => here(u.roles?.teacher));
  const known = new Set(staff.map((u) => u.id));
  const homeroom = new Map<string, string>();
  const teaches = new Map<string, Map<string, number>>();
  // Ids grow with time, so a homeroom made later wins over last year's.
  for (const s of [...sections].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!s.teacher || !known.has(s.teacher)) continue;
    if (s.subject === HOMEROOM) for (const id of ids(s.students)) homeroom.set(id, s.teacher);
    const word = s.subject && Object.hasOwn(SUBJECT, s.subject) ? SUBJECT[s.subject] : undefined;
    if (!word) continue;
    const n = teaches.get(s.teacher) ?? new Map<string, number>();
    teaches.set(s.teacher, n.set(word, (n.get(word) ?? 0) + 1));
  }
  const base = (u: CleverUser) => ({ subject: u.id, firstName: u.name?.first ?? "", lastName: u.name?.last ?? "", email: u.email ?? "" });
  return [
    ...staff.map((u): RosterPerson => ({ ...base(u), role: "teacher", title: u.roles!.teacher!.title, teaches: [...(teaches.get(u.id) ?? [])].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] })),
    ...students.filter((u) => here(u.roles?.student) && !known.has(u.id)).map((u): RosterPerson => ({ ...base(u), role: "student", grade: gradeOf(u.roles!.student!.grade), homeroom: homeroom.get(u.id) })),
  ];
}
