/**
 * Invitations, members and approved hardware devices for real schools.
 * Demo schools have fixed fictional accounts and take no invitations.
 */
import { bool, isObj, num, oneOf, str, ValidationError } from "@/lib/commands";
import { ingestCount } from "@/lib/engine";
import { displayNameOf, EMAIL, roomName } from "@/lib/roster-file";
import { TEMPLATE_DIRECTORY } from "@/lib/school";
import type { FacilityId, Role, Student, Teacher } from "@/lib/types";
import { recordAccess, ROLE_NAME } from "./access-log";
import { hashPassword, newId, newToken, passwordProblem, refreshSession, sha256, type Session } from "./auth";
import { inSchool, lockSchool, toJson, type Db, type Tx } from "./db";
import { HttpError } from "./errors";
import { takeByAddress } from "./limits";
import { mailReady, publicUrl, sendMail } from "./mail";
import { getSchool, insertRows, rosterChanged, upsertStudents, upsertTeachers } from "./repo";
import { createInvitation, updateSchoolAsSystem, type InvitationInput } from "./schools";

const FACILITIES: FacilityId[] = ["b1-boys", "b1-girls", "b2-boys", "b2-girls", "b3-boys", "b3-girls", "b3-neutral"];

const facilityName = (id: FacilityId) => TEMPLATE_DIRECTORY.facilities.find((f) => f.id === id)!.name;

function requireAdmin(session: Session) {
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can manage people and devices.");
}

/** Runs a change as an administrator: takes the school's turn, then checks that they still are one. */
export function asAdmin<T>(db: Db, session: Session, fn: (t: Tx) => Promise<T>): Promise<T> {
  return inSchool(db, session.schoolId, async (t) => {
    await lockSchool(t);
    const live = await refreshSession(t, session);
    if (!live) throw new HttpError(401, "Please sign in again.");
    requireAdmin(live);
    return fn(t);
  });
}

/** Reads something as an administrator. */
export function readAsAdmin<T>(db: Db, session: Session, fn: (t: Tx) => Promise<T>): Promise<T> {
  requireAdmin(session);
  return inSchool(db, session.schoolId, fn);
}

export async function requireRealSchool(t: Tx) {
  const school = await getSchool(t, t.schoolId!);
  if (!school) throw new HttpError(404, "School not found.");
  if (school.is_demo) throw new HttpError(403, "Demo schools use fixed fictional accounts. Invitations and devices are available in real schools.");
  return school;
}

/* ------------------------------ Invitations ----------------------------- */

export async function parseInvitation(t: Tx, body: unknown): Promise<InvitationInput> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const email = str(body, "email", { max: 254, pattern: EMAIL })!.toLowerCase();
  const role = oneOf(body, "role", ["student", "teacher", "monitor", "admin"] as const)!;
  const name = str(body, "name", { max: 80, min: 2 })!;
  const details: InvitationInput["details"] = { name };
  if (role === "student") {
    details.grade = num(body, "grade", { min: 9, max: 12, int: true })!;
    // No homeroom is fine: the student then says whose class they are in when they ask for a pass.
    details.teacherId = str(body, "teacherId", { max: 80, optional: true });
    if (details.teacherId && !(await t.one("SELECT 1 FROM memberships WHERE school_id = $1 AND teacher_id = $2 AND status = 'active'", [t.schoolId, details.teacherId]))) throw new ValidationError("Choose a teacher at this school");
  }
  if (role === "teacher") {
    details.title = oneOf(body, "title", ["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."] as const)!;
    details.subject = str(body, "subject", { max: 60 })!;
    details.room = str(body, "room", { max: 40 })!;
    details.floor = num(body, "floor", { min: 1, max: 3, int: true })!;
  }
  return { email, role, details };
}

export async function inviteMember(db: Db, session: Session, body: unknown) {
  const made = await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const input = await parseInvitation(t, body);
    const existing = await t.one<{ joined_at: number | null }>("SELECT u.joined_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND u.email = $2 AND m.status = 'active'", [t.schoolId, input.email]);
    if (existing) throw new HttpError(409, existing.joined_at ? "That person is already a member of this school." : "That person has been added already but hasn't signed in yet. Find them in the list and send them a sign-in link.");
    const token = await createInvitation(t, input, { userId: session.userId, name: session.userName });
    return { token, email: input.email, role: input.role };
  });
  return { ...made, emailed: await emailInvitation(session, made) };
}

/** Sends the link when the server can send email. False means the administrator has to pass it on. */
export const emailInvitation = (by: Session, i: { token: string; email: string; role: Role }) =>
  sendMail({
    to: i.email,
    subject: `Your HallTempo invitation (${by.schoolName})`,
    lines: [`${by.userName} invited you to HallTempo at ${by.schoolName} (${ROLE_NAME[i.role].toLowerCase()}).`, "HallTempo is how the school handles hall passes. The link works once, for 7 days."],
    link: { label: "Set up your account", url: `${publicUrl()}/app/invite#token=${i.token}` },
  });

export function listInvitations(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) =>
    (
      await t.all<{ id: string; email: string; role: Role; details_json: { name?: string }; created_at: number; expires_at: number }>(
        "SELECT id, email, role, details_json, created_at, expires_at FROM invitations WHERE school_id = $1 AND user_id IS NULL AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC",
        [t.schoolId, Date.now()],
      )
    ).map((r) => ({ id: r.id, email: r.email, role: r.role, name: r.details_json.name ?? "", createdAt: r.created_at, expiresAt: r.expires_at })),
  );
}

export async function revokeInvitation(db: Db, session: Session, id: string) {
  await asAdmin(db, session, async (t) => {
    const inv = await t.one<{ email: string; role: Role }>("UPDATE invitations SET revoked_at = $1 WHERE id = $2 AND school_id = $3 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING email, role", [Date.now(), id, t.schoolId]);
    if (!inv) throw new HttpError(404, "Invitation not found.");
    await recordAccess(t, "invitation.revoked", { actor: session.userName, target: inv.email, detail: ROLE_NAME[inv.role] });
  });
}

interface InvitationRow {
  id: string;
  school_name: string;
  school_id: string;
  email: string;
  role: Role;
  details_json: InvitationInput["details"];
  expires_at: number;
  accepted_at: number | null;
  revoked_at: number | null;
  /** Set when the school added this person to its roster before they ever signed in. */
  user_id: string | null;
}

async function findInvitation(t: Tx, token: string): Promise<InvitationRow> {
  const inv = await t.one<InvitationRow>("SELECT i.*, s.name AS school_name FROM invitations i JOIN schools s ON s.id = i.school_id WHERE i.token_hash = $1", [sha256(token)]);
  if (!inv || inv.revoked_at) throw new HttpError(404, "This invitation link is not valid or was withdrawn.");
  if (inv.accepted_at) throw new HttpError(410, "This invitation has already been used. Sign in instead.");
  if (inv.expires_at <= Date.now()) throw new HttpError(410, "This invitation has expired. Ask your administrator for a new one.");
  return inv;
}

/**
 * Finds an invitation for someone who is not signed in. Only links that don't
 * exist are counted against the address: a whole school may join from one
 * network, and a real link always works however many wrong ones came before.
 */
async function openInvitation(db: Db, token: string, address: string): Promise<{ schoolId: string; inv: InvitationRow }> {
  try {
    const found = token.length >= 20 && token.length <= 200 ? await db.one<{ id: string | null }>("SELECT school_by_token('invitation', $1) AS id", [sha256(token)]) : null;
    if (!found?.id) throw new HttpError(404, "This invitation link is not valid.");
    const schoolId = found.id;
    return { schoolId, inv: await inSchool(db, schoolId, (t) => findInvitation(t, token)) };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) await takeByAddress(db, "link", address, "Too many links that don't exist were tried from this network.");
    throw e;
  }
}

export async function previewInvitation(db: Db, token: string, address: string) {
  const { schoolId, inv } = await openInvitation(db, token, address);
  const school = (await inSchool(db, schoolId, (t) => getSchool(t, schoolId)))!;
  return { schoolName: school.name, schoolCode: school.code, email: inv.email, role: inv.role, name: inv.details_json.name ?? "", onRoster: Boolean(inv.user_id) };
}

/**
 * Creates the account, the school record and the membership.
 *
 * The account is for this school only, so the person always chooses a password
 * here. Someone who was removed and is invited again gets their old account
 * back with the new password. Someone the school already added (see
 * roster.ts) only sets a password: their name, grade and room stay as they are.
 */
export async function acceptInvitation(db: Db, body: unknown, address: string): Promise<{ schoolId: string; membershipId: string; userId: string; name: string; email: string }> {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const token = str(body, "token", { max: 200 })!;
  const password = typeof body.password === "string" ? body.password : "";
  const typedName = str(body, "name", { max: 80, min: 2, optional: true });

  const { schoolId, inv: opened } = await openInvitation(db, token, address);
  const problem = passwordProblem(password, [typedName, opened.details_json.name, opened.email, opened.school_name]);
  if (problem) throw new ValidationError(problem);
  const passwordHash = await hashPassword(password); // slow, so before the school's turn is taken

  return inSchool(db, schoolId, async (t) => {
    await lockSchool(t);
    const inv = await findInvitation(t, token);
    await requireRealSchool(t);
    const details = inv.details_json;
    if (inv.user_id) {
      const me = await t.one<{ membership_id: string; name: string; email: string; role: Role; joined_at: number | null }>(
        "SELECT m.id AS membership_id, u.name, u.email, m.role, u.joined_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND u.id = $2 AND m.status = 'active' FOR UPDATE OF u",
        [schoolId, inv.user_id],
      );
      if (!me) throw new HttpError(404, "This link is not valid any more. Ask your school's office.");
      if (me.joined_at) throw new HttpError(409, "This account is already set up. Sign in instead.");
      await t.run("UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1", [inv.user_id, passwordHash, Date.now()]);
      await t.run("UPDATE invitations SET accepted_at = $1 WHERE id = $2", [Date.now(), inv.id]);
      await recordAccess(t, "member.joined", { actor: me.name, target: me.name, detail: `${ROLE_NAME[me.role]}, ${me.email}`, address });
      return { schoolId, membershipId: me.membership_id, userId: inv.user_id, name: me.name, email: me.email };
    }
    const name = (typedName ?? details.name ?? "").trim();
    if (name.length < 2) throw new ValidationError("Please enter your name");
    const now = Date.now();
    if (await t.one("SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND u.email = $2 AND m.status = 'active'", [schoolId, inv.email])) throw new HttpError(409, "This person is already a member of this school. Sign in instead.");
    const user = await t.one<{ id: string }>(
      "INSERT INTO users (id, school_id, email, name, password_hash, is_demo, created_at) VALUES ($1, $2, $3, $4, $5, false, $6) ON CONFLICT (school_id, email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash, password_changed_at = excluded.created_at, totp_secret = NULL, totp_pending = NULL, totp_since = NULL, recovery_codes_json = NULL RETURNING id",
      [newId("usr"), schoolId, inv.email, name, passwordHash, now],
    );
    const userId = user!.id;
    const existing = await t.one<{ id: string }>("SELECT id FROM memberships WHERE school_id = $1 AND user_id = $2", [schoolId, userId]);
    // The address may have been given to somebody new since: a Google or Clever account linked before must not open this one.
    await t.run("DELETE FROM identities WHERE school_id = $1 AND user_id = $2", [schoolId, userId]);

    let studentId: string | null = null;
    let teacherId: string | null = null;
    const [first, ...rest] = name.split(/\s+/);
    const last = rest.join(" ") || first;
    if (inv.role === "student") {
      studentId = newId("s");
      const s: Student = { id: studentId, firstName: first, lastName: last, grade: (details.grade ?? 9) as Student["grade"], teacherId: details.teacherId ?? "" };
      await upsertStudents(t, [s]);
    } else if (inv.role === "teacher") {
      teacherId = newId("t");
      const teacher: Teacher = { id: teacherId, name, displayName: displayNameOf(first, last, details.title), subject: details.subject ?? "", room: roomName(details.room), floor: (details.floor ?? 1) as Teacher["floor"] };
      await upsertTeachers(t, [teacher]);
    }
    const membershipId = existing?.id ?? newId("m");
    await t.run(
      "INSERT INTO memberships (id, school_id, user_id, role, student_id, teacher_id, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7) ON CONFLICT (school_id, user_id) DO UPDATE SET role = excluded.role, student_id = excluded.student_id, teacher_id = excluded.teacher_id, status = 'active', removed_by = NULL",
      [membershipId, schoolId, userId, inv.role, studentId, teacherId, now],
    );
    await t.run("UPDATE invitations SET accepted_at = $1 WHERE id = $2", [now, inv.id]);
    await recordAccess(t, "member.joined", { actor: name, target: name, detail: `${ROLE_NAME[inv.role]}, ${inv.email}${details.name && details.name !== name ? `, invited as ${details.name}` : ""}`, address });
    return { schoolId, membershipId, userId, name, email: inv.email };
  });
}

/* -------------------------------- Members ------------------------------- */

export function listMembers(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) =>
    (
      await t.all<{ id: string; role: Role; joined_at: number | null; name: string; email: string | null; is_demo: boolean; two_step: boolean; student_id: string | null; teacher_id: string | null; google: boolean; clever: boolean }>(
        `SELECT m.id, m.role, u.joined_at, u.name, u.email, u.is_demo, u.totp_since IS NOT NULL AS two_step, m.student_id, m.teacher_id,
                EXISTS (SELECT 1 FROM identities i WHERE i.school_id = m.school_id AND i.user_id = u.id AND i.provider = 'google' AND i.confirmed) AS google,
                EXISTS (SELECT 1 FROM identities i WHERE i.school_id = m.school_id AND i.user_id = u.id AND i.provider = 'clever' AND i.confirmed) AS clever
           FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND m.status = 'active' ORDER BY u.name`,
        [t.schoolId],
      )
    ).map((r) => ({
      id: r.id,
      role: r.role,
      name: r.name,
      email: r.email,
      demo: r.is_demo,
      joinedAt: r.joined_at, // null = was added but has never signed in
      twoStep: r.two_step,
      isYou: r.id === session.membershipId,
      personId: r.student_id ?? r.teacher_id, // their entry in the directory, with grade, homeroom or room
      signsInWith: [...(r.google ? ["Google"] : []), ...(r.clever ? ["Clever"] : [])],
    })),
  );
}

/** A member of the administrator's own school, or 404. */
export async function findMember(t: Tx, membershipId: string) {
  const m = await t.one<{ user_id: string; role: Role; name: string; email: string }>("SELECT m.user_id, m.role, u.name, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = $1 AND m.school_id = $2 AND m.status = 'active'", [membershipId, t.schoolId]);
  if (!m) throw new HttpError(404, "Member not found.");
  return m;
}

const TITLES = ["", "Mr.", "Ms.", "Mrs.", "Mx.", "Dr."] as const;

/** Changes a student's or teacher's details. The email stays: it is how they sign in, so a new one means removing and inviting. */
export async function editMember(db: Db, session: Session, body: unknown) {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const id = str(body, "id", { max: 80 })!;
  const first = str(body, "firstName", { max: 60 })!;
  const last = str(body, "lastName", { max: 60 })!;
  const name = `${first} ${last}`.slice(0, 80);
  await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const m = await t.one<{ user_id: string; role: Role; name: string; student_id: string | null; teacher_id: string | null }>("SELECT m.user_id, m.role, u.name, m.student_id, m.teacher_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = $1 AND m.school_id = $2 AND m.status = 'active'", [id, t.schoolId]);
    if (!m) throw new HttpError(404, "Member not found.");
    let now = "";
    if (m.student_id) {
      const grade = num(body, "grade", { min: 9, max: 12, int: true })!;
      const homeroom = str(body, "teacherId", { max: 80, optional: true });
      const teacher = homeroom ? await t.one<{ display_name: string }>("SELECT te.display_name FROM teachers te JOIN memberships x ON x.school_id = te.school_id AND x.teacher_id = te.id AND x.status = 'active' WHERE te.school_id = $1 AND te.id = $2", [t.schoolId, homeroom]) : null;
      if (homeroom && !teacher) throw new ValidationError("Choose a teacher at this school");
      await t.run("UPDATE students SET first_name = $3, last_name = $4, grade = $5, teacher_id = $6 WHERE school_id = $1 AND id = $2", [t.schoolId, m.student_id, first, last, grade, homeroom ?? null]);
      now = `Grade ${grade}, ${teacher ? `homeroom ${teacher.display_name}` : "no homeroom"}`;
    } else if (m.teacher_id) {
      const title = oneOf(body, "title", TITLES, true) ?? "";
      const subject = str(body, "subject", { max: 60, optional: true }) ?? "";
      const room = roomName(str(body, "room", { max: 40, optional: true }));
      const floor = num(body, "floor", { min: 1, max: 3, int: true })!;
      const shown = displayNameOf(first, last, title);
      await t.run("UPDATE teachers SET name = $3, display_name = $4, subject = $5, room = $6, floor = $7 WHERE school_id = $1 AND id = $2", [t.schoolId, m.teacher_id, name, shown, subject, room, floor]);
      now = [shown, subject, room, `floor ${floor}`].filter(Boolean).join(", ");
    } else throw new HttpError(400, "Only students' and teachers' details can be changed here.");
    await t.run("UPDATE users SET name = $2 WHERE id = $1", [m.user_id, name]);
    await rosterChanged(t);
    await recordAccess(t, "member.changed", { actor: session.userName, target: name, detail: `${m.name !== name ? `Name was ${m.name}. ` : ""}Now: ${now}` });
  });
}

export async function removeMember(db: Db, session: Session, membershipId: string) {
  await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    if (membershipId === session.membershipId) throw new HttpError(400, "You can't remove yourself. Ask another administrator.");
    const m = await findMember(t, membershipId);
    await t.run("UPDATE memberships SET status = 'removed', removed_by = $2 WHERE id = $1", [membershipId, session.userName]);
    await t.run("DELETE FROM sessions WHERE membership_id = $1", [membershipId]);
    await t.run("UPDATE invitations SET revoked_at = $1 WHERE school_id = $2 AND user_id = $3 AND accepted_at IS NULL AND revoked_at IS NULL", [Date.now(), t.schoolId, m.user_id]);
    await rosterChanged(t);
    await recordAccess(t, "member.removed", { actor: session.userName, target: m.name, detail: `${ROLE_NAME[m.role]}, ${m.email}` });
  });
}

/* ------------- Links for people the school added to its roster ------------- */

const LINK_DAYS = 14;
export const LINKS_AT_ONCE = 50;

/**
 * Makes sign-in links for people who were added but have never been in. An
 * older link of the same person stops working. Emails them when the server
 * can; whatever could not be emailed comes back so the school can hand it out.
 */
export async function setupLinks(db: Db, session: Session, body: unknown): Promise<{ emailed: number; links: { name: string; email: string; role: Role; url: string }[]; days: number }> {
  if (!isObj(body) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > LINKS_AT_ONCE || !body.ids.every((x) => typeof x === "string" && x.length <= 80)) throw new ValidationError(`Choose 1 to ${LINKS_AT_ONCE} people`);
  const ids = body.ids as string[];
  const now = Date.now();
  const made = await asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    const people = await t.all<{ user_id: string; name: string; email: string; role: Role }>(
      "SELECT u.id AS user_id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = $1 AND m.id = ANY($2) AND m.status = 'active' AND u.joined_at IS NULL AND u.email IS NOT NULL ORDER BY u.name",
      [t.schoolId, ids],
    );
    if (!people.length) return [];
    await t.run("UPDATE invitations SET revoked_at = $1 WHERE school_id = $2 AND user_id = ANY($3) AND accepted_at IS NULL AND revoked_at IS NULL", [now, t.schoolId, people.map((p) => p.user_id)]);
    const links = people.map((p) => ({ ...p, token: newToken() }));
    await insertRows(
      t,
      "invitations",
      { id: "text", school_id: "text", email: "text", role: "text", details_json: "jsonb", token_hash: "text", created_by: "text", created_at: "bigint", expires_at: "bigint", user_id: "text" },
      links.map((l) => ({ id: newId("inv"), school_id: t.schoolId, email: l.email, role: l.role, details_json: { name: l.name }, token_hash: sha256(l.token), created_by: session.userId, created_at: now, expires_at: now + LINK_DAYS * 86_400_000, user_id: l.user_id })),
    );
    await recordAccess(t, "invitation.created", { actor: session.userName, target: links.length === 1 ? links[0].name : `${links.length} people`, detail: `Sign-in ${links.length === 1 ? "link" : `links for ${links.map((l) => l.name).join(", ")}`}` });
    return links;
  });
  const failed: typeof made = [];
  if (!mailReady()) failed.push(...made);
  else
    for (let i = 0; i < made.length; i += 5)
      await Promise.all(
        made.slice(i, i + 5).map(async (l) => {
          const sent = await sendMail({
            to: l.email,
            subject: `Set up your HallTempo account (${session.schoolName})`,
            lines: [`${session.schoolName} uses HallTempo for hall passes and has added you (${ROLE_NAME[l.role].toLowerCase()}).`, `Choose a password to get started. The link works once, for ${LINK_DAYS} days.`],
            link: { label: "Set up your account", url: `${publicUrl()}/app/invite#token=${l.token}` },
          });
          if (!sent) failed.push(l);
        }),
      );
  return { emailed: made.length - failed.length, days: LINK_DAYS, links: failed.map((l) => ({ name: l.name, email: l.email, role: l.role, url: `/app/invite#token=${l.token}` })) };
}

/* --------------------------- Hardware devices --------------------------- */

export function createDevice(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, async (t) => {
    const school = await requireRealSchool(t);
    if (school.sim_mode !== "hardware") throw new HttpError(400, "This school does not accept hardware counts.");
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const name = str(body, "name", { max: 80, min: 2 })!;
    if (!Array.isArray(body.facilityIds) || !body.facilityIds.length) throw new ValidationError("Choose at least one bathroom entrance");
    const facilityIds = body.facilityIds as FacilityId[];
    if (!facilityIds.every((f) => FACILITIES.includes(f))) throw new ValidationError("Unknown bathroom");
    const token = `rpd_${newToken()}`;
    const id = newId("dev");
    await t.run("INSERT INTO devices (id, school_id, name, token_hash, facility_ids_json, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)", [id, t.schoolId, name, sha256(token), toJson(facilityIds), session.userId, Date.now()]);
    await recordAccess(t, "device.created", { actor: session.userName, target: name, detail: `Doorway counter for ${facilityIds.map(facilityName).join(", ")}` });
    return { id, token, name, facilityIds };
  });
}

export function listDevices(db: Db, session: Session) {
  return readAsAdmin(db, session, async (t) =>
    (
      await t.all<{ id: string; name: string; facility_ids_json: FacilityId[]; created_at: number; last_seen_at: number | null; revoked_at: number | null }>(
        "SELECT id, name, facility_ids_json, created_at, last_seen_at, revoked_at FROM devices WHERE school_id = $1 ORDER BY created_at DESC",
        [t.schoolId],
      )
    ).map((r) => ({ id: r.id, name: r.name, facilityIds: r.facility_ids_json, createdAt: r.created_at, lastSeenAt: r.last_seen_at, revoked: Boolean(r.revoked_at) })),
  );
}

export async function revokeDevice(db: Db, session: Session, id: string) {
  await asAdmin(db, session, async (t) => {
    const d = await t.one<{ name: string }>("UPDATE devices SET revoked_at = $1 WHERE id = $2 AND school_id = $3 AND revoked_at IS NULL RETURNING name", [Date.now(), id, t.schoolId]);
    if (!d) throw new HttpError(404, "Device not found.");
    await recordAccess(t, "device.revoked", { actor: session.userName, target: d.name });
  });
}

/**
 * Anonymous doorway counts from an approved device. Accepted fields: the
 * bathroom id and, per event, a direction and an optional time. Nothing that
 * could identify a person is accepted or stored.
 */
export async function ingestHardware(db: Db, bearer: string | null, body: unknown) {
  const refused = new HttpError(401, "Missing or invalid device token.");
  if (!bearer || !bearer.startsWith("rpd_") || bearer.length > 200) throw refused;
  const schoolId = (await db.one<{ id: string | null }>("SELECT school_by_token('device', $1) AS id", [sha256(bearer)]))?.id;
  if (!schoolId) throw refused;
  return inSchool(db, schoolId, async (t) => {
    const device = await t.one<{ id: string; facility_ids_json: FacilityId[]; revoked_at: number | null }>("SELECT id, facility_ids_json, revoked_at FROM devices WHERE token_hash = $1", [sha256(bearer)]);
    if (!device || device.revoked_at) throw refused;
    const school = await getSchool(t, schoolId);
    if (!school || school.is_demo || school.sim_mode !== "hardware") throw new HttpError(403, "This school does not accept hardware counts.");
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const facilityId = oneOf(body, "facilityId", FACILITIES)!;
    if (!device.facility_ids_json.includes(facilityId)) throw new HttpError(403, "This device is not approved for that bathroom.");
    if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 200) throw new ValidationError("events must be a list of 1 to 200 counts");
    const realNow = Date.now();
    const events = body.events.map((e) => {
      if (!isObj(e)) throw new ValidationError("Each event must be an object");
      const direction = oneOf(e, "direction", ["entry", "exit"] as const)!;
      const at = num(e, "at", { optional: true }) ?? realNow;
      if (Math.abs(at - realNow) > 15 * 60_000) throw new ValidationError("Event times must be within 15 minutes of now (send ms since 1970, UTC)");
      bool(e, "test");
      return { direction, at };
    });
    events.sort((a, b) => a.at - b.at);
    await updateSchoolAsSystem(t, (world) => {
      let f = world.sim.facilities[facilityId];
      const cap = world.state.settings.facilityCapacity[facilityId];
      for (const e of events) f = ingestCount(f, e.direction, e.at + world.state.clockOffset, cap);
      return { ...world, sim: { ...world.sim, facilities: { ...world.sim.facilities, [facilityId]: f } } };
    });
    await t.run("UPDATE devices SET last_seen_at = $1 WHERE id = $2", [realNow, device.id]);
    return { accepted: events.length };
  });
}
