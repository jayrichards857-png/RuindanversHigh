/**
 * Invitations, members and approved hardware devices for real schools.
 * Demo schools have fixed fictional accounts and take no invitations.
 */
import { bool, isObj, num, oneOf, str, ValidationError } from "@/lib/commands";
import { ingestCount } from "@/lib/engine";
import { getFacility } from "@/lib/school";
import type { FacilityId, Role, Student, Teacher } from "@/lib/types";
import { recordAccess, recordFailedSignIn } from "./access-log";
import { hashPassword, newId, newToken, passwordProblem, refreshSession, sha256, verifyPassword, type Session } from "./auth";
import { tx, type Db } from "./db";
import { limitGuesses, takeByAddress, type Guess } from "./limits";
import { getSchool, loadDirectory, upsertStudent, upsertTeacher } from "./repo";
import { HttpError, createInvitation, updateSchoolAsSystem, type InvitationInput } from "./schools";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const FACILITIES: FacilityId[] = ["b1-boys", "b1-girls", "b2-boys", "b2-girls", "b3-boys", "b3-girls", "b3-neutral"];

const ROLE_NAME: Record<Role, string> = { student: "Student", teacher: "Teacher", admin: "Administrator" };

function requireAdmin(session: Session) {
  if (session.role !== "admin") throw new HttpError(403, "Only administrators can manage people and devices.");
}

/** Runs a change as an administrator, checking inside the transaction that they still are one. */
function asAdmin<T>(db: Db, session: Session, fn: () => T): T {
  return tx(db, () => {
    const live = refreshSession(db, session);
    if (!live) throw new HttpError(401, "Please sign in again.");
    requireAdmin(live);
    return fn();
  });
}

function requireRealSchool(db: Db, session: Session) {
  const school = getSchool(db, session.schoolId);
  if (!school) throw new HttpError(404, "School not found.");
  if (school.is_demo) throw new HttpError(403, "Demo schools use fixed fictional accounts. Invitations and devices are available in real schools.");
  return school;
}

/* ------------------------------ Invitations ----------------------------- */

export function parseInvitation(db: Db, schoolId: string, body: unknown): InvitationInput {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const email = str(body, "email", { max: 254, pattern: EMAIL })!.toLowerCase();
  const role = oneOf(body, "role", ["student", "teacher", "admin"] as const)!;
  const name = str(body, "name", { max: 80, min: 2 })!;
  const details: InvitationInput["details"] = { name };
  if (role === "student") {
    details.grade = num(body, "grade", { min: 9, max: 12, int: true })!;
    details.teacherId = str(body, "teacherId", { max: 80 })!;
    if (!db.prepare("SELECT 1 FROM teachers WHERE school_id = ? AND id = ?").get(schoolId, details.teacherId)) throw new ValidationError("Choose a teacher who has joined this school");
  }
  if (role === "teacher") {
    details.title = oneOf(body, "title", ["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."] as const)!;
    details.subject = str(body, "subject", { max: 60 })!;
    details.room = str(body, "room", { max: 40 })!;
    details.floor = num(body, "floor", { min: 1, max: 3, int: true })!;
  }
  return { email, role, details };
}

export function inviteMember(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, () => {
    requireRealSchool(db, session);
    const input = parseInvitation(db, session.schoolId, body);
    const existing = db
      .prepare("SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = ? AND lower(u.email) = ? AND m.status = 'active'")
      .get(session.schoolId, input.email);
    if (existing) throw new HttpError(409, "That person is already a member of this school.");
    const token = createInvitation(db, session.schoolId, input, { userId: session.userId, name: session.userName });
    return { token, email: input.email, role: input.role };
  });
}

export function listInvitations(db: Db, session: Session) {
  requireAdmin(session);
  return (
    db.prepare("SELECT id, email, role, details_json, created_at, expires_at FROM invitations WHERE school_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC").all(session.schoolId, Date.now()) as Record<string, unknown>[]
  ).map((r) => ({ id: r.id, email: r.email, role: r.role, name: (JSON.parse(r.details_json as string) as { name?: string }).name ?? "", createdAt: r.created_at, expiresAt: r.expires_at }));
}

export function revokeInvitation(db: Db, session: Session, id: string) {
  asAdmin(db, session, () => {
    const inv = db.prepare("SELECT email, role FROM invitations WHERE id = ? AND school_id = ? AND accepted_at IS NULL AND revoked_at IS NULL").get(id, session.schoolId) as { email: string; role: Role } | undefined;
    if (!inv) throw new HttpError(404, "Invitation not found.");
    db.prepare("UPDATE invitations SET revoked_at = ? WHERE id = ?").run(Date.now(), id);
    recordAccess(db, session.schoolId, "invitation.revoked", { actor: session.userName, target: inv.email, detail: ROLE_NAME[inv.role] });
  });
}

interface InvitationRow {
  id: string;
  school_id: string;
  email: string;
  role: Role;
  details_json: string;
  expires_at: number;
  accepted_at: number | null;
  revoked_at: number | null;
}

function findInvitation(db: Db, token: string): InvitationRow {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) throw new HttpError(404, "This invitation link is not valid.");
  const inv = db.prepare("SELECT * FROM invitations WHERE token_hash = ?").get(sha256(token)) as InvitationRow | undefined;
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
function openInvitation(db: Db, token: string, address: string): InvitationRow {
  try {
    return findInvitation(db, token);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) takeByAddress(db, "invitation", address, "Too many invitation links that don't exist were tried from this network.");
    throw e;
  }
}

export function previewInvitation(db: Db, token: string, address: string) {
  const inv = openInvitation(db, token, address);
  const school = getSchool(db, inv.school_id)!;
  const details = JSON.parse(inv.details_json) as InvitationInput["details"];
  // Doesn't say whether this email already has an account: an administrator could otherwise invite any address to find out.
  return { schoolName: school.name, schoolCode: school.code, email: inv.email, role: inv.role, name: details.name ?? "" };
}

type Account = { id: string; password_hash: string | null };
const findAccount = (db: Db, email: string) => db.prepare("SELECT id, password_hash FROM users WHERE lower(email) = ?").get(email) as Account | undefined;

/** Creates (or links) the account, the school record and the membership. */
export function acceptInvitation(db: Db, body: unknown, from: Omit<Guess, "email">): { membershipId: string; userId: string } {
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const token = str(body, "token", { max: 200 })!;
  const password = typeof body.password === "string" ? body.password : "";

  // The password is checked before the transaction below, so that a wrong guess stays counted when nothing is saved.
  const { email } = openInvitation(db, token, from.address);
  const known = findAccount(db, email);
  const problem = passwordProblem(password);
  if (problem) throw new ValidationError(problem);
  const wrong = (last: boolean) => recordFailedSignIn(db, known!.id, last, { address: from.address, detail: "Wrong password, while using an invitation" });
  if (known?.password_hash && !limitGuesses(db, { ...from, email }, () => verifyPassword(password, known.password_hash), wrong)) {
    throw new HttpError(401, "This email already has a RealPass account. Enter that account's password to join this school.");
  }
  const passwordHash = known?.password_hash ? null : hashPassword(password);

  return tx(db, () => {
    const inv = findInvitation(db, token);
    const school = getSchool(db, inv.school_id)!;
    if (school.is_demo) throw new HttpError(403, "Demo schools do not take invitations.");
    const details = JSON.parse(inv.details_json) as InvitationInput["details"];
    const name = (str(body, "name", { max: 80, min: 2, optional: true }) ?? details.name ?? "").trim();
    if (name.length < 2) throw new ValidationError("Please enter your name");
    const now = Date.now();
    let user = findAccount(db, inv.email);
    if ((user?.password_hash ?? null) !== (known?.password_hash ?? null)) throw new HttpError(409, "This account just changed. Please try again.");
    if (passwordHash) {
      if (user) db.prepare("UPDATE users SET password_hash = ?, name = ? WHERE id = ?").run(passwordHash, name, user.id);
      else {
        user = { id: newId("usr"), password_hash: passwordHash };
        db.prepare("INSERT INTO users (id, email, name, password_hash, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)").run(user.id, inv.email, name, passwordHash, now);
      }
    }
    const userId = user!.id;
    let studentId: string | null = null;
    let teacherId: string | null = null;
    const [first, ...rest] = name.split(/\s+/);
    const last = rest.join(" ") || first;
    if (inv.role === "student") {
      studentId = newId("s");
      const s: Student = { id: studentId, firstName: first, lastName: last, grade: (details.grade ?? 9) as Student["grade"], teacherId: details.teacherId ?? "" };
      upsertStudent(db, school.id, s);
    } else if (inv.role === "teacher") {
      teacherId = newId("t");
      const t: Teacher = { id: teacherId, name, displayName: `${details.title ?? "Mx."} ${last}`, subject: details.subject ?? "", room: details.room ?? "", floor: (details.floor ?? 1) as Teacher["floor"] };
      upsertTeacher(db, school.id, t);
    }
    const existing = db.prepare("SELECT id FROM memberships WHERE school_id = ? AND user_id = ?").get(school.id, userId) as { id: string } | undefined;
    let membershipId: string;
    if (existing) {
      membershipId = existing.id;
      db.prepare("UPDATE memberships SET role = ?, student_id = ?, teacher_id = ?, status = 'active' WHERE id = ?").run(inv.role, studentId, teacherId, membershipId);
    } else {
      membershipId = newId("m");
      db.prepare("INSERT INTO memberships (id, school_id, user_id, role, student_id, teacher_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)").run(membershipId, school.id, userId, inv.role, studentId, teacherId, now);
    }
    db.prepare("UPDATE invitations SET accepted_at = ? WHERE id = ?").run(now, inv.id);
    recordAccess(db, school.id, "member.joined", { actor: name, target: name, detail: `${ROLE_NAME[inv.role]}, ${inv.email}${details.name && details.name !== name ? `, invited as ${details.name}` : ""}`, address: from.address });
    return { membershipId, userId };
  });
}

/* -------------------------------- Members ------------------------------- */

export function listMembers(db: Db, session: Session) {
  requireAdmin(session);
  return (
    db.prepare("SELECT m.id, m.role, m.status, m.created_at, u.name, u.email, u.is_demo FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.school_id = ? AND m.status = 'active' ORDER BY m.role, u.name").all(session.schoolId) as Record<string, unknown>[]
  ).map((r) => ({ id: r.id, role: r.role, name: r.name, email: r.email, demo: Boolean(r.is_demo), joinedAt: r.created_at, isYou: r.id === session.membershipId }));
}

export function removeMember(db: Db, session: Session, membershipId: string) {
  asAdmin(db, session, () => {
    requireRealSchool(db, session);
    if (membershipId === session.membershipId) throw new HttpError(400, "You can't remove yourself. Ask another administrator.");
    const m = db.prepare("SELECT m.role, u.name, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.school_id = ? AND m.status = 'active'").get(membershipId, session.schoolId) as { role: Role; name: string; email: string } | undefined;
    if (!m) throw new HttpError(404, "Member not found.");
    db.prepare("UPDATE memberships SET status = 'removed' WHERE id = ?").run(membershipId);
    db.prepare("DELETE FROM sessions WHERE membership_id = ?").run(membershipId);
    recordAccess(db, session.schoolId, "member.removed", { actor: session.userName, target: m.name, detail: `${ROLE_NAME[m.role]}, ${m.email}` });
  });
}

/* --------------------------- Hardware devices --------------------------- */

export function createDevice(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, () => addDevice(db, session, body));
}

function addDevice(db: Db, session: Session, body: unknown) {
  const school = requireRealSchool(db, session);
  if (school.sim_mode !== "hardware") throw new HttpError(400, "This school does not accept hardware counts.");
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const name = str(body, "name", { max: 80, min: 2 })!;
  if (!Array.isArray(body.facilityIds) || !body.facilityIds.length) throw new ValidationError("Choose at least one bathroom entrance");
  const facilityIds = body.facilityIds.map((f) => (FACILITIES.includes(f as FacilityId) ? (f as FacilityId) : (() => { throw new ValidationError("Unknown bathroom"); })()));
  const token = `rpd_${newToken()}`;
  const id = newId("dev");
  db.prepare("INSERT INTO devices (id, school_id, name, token_hash, facility_ids_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, session.schoolId, name, sha256(token), JSON.stringify(facilityIds), session.userId, Date.now());
  recordAccess(db, session.schoolId, "device.created", { actor: session.userName, target: name, detail: `Doorway counter for ${facilityIds.map((f) => getFacility(f).name).join(", ")}` });
  return { id, token, name, facilityIds };
}

export function listDevices(db: Db, session: Session) {
  requireAdmin(session);
  return (db.prepare("SELECT id, name, facility_ids_json, created_at, last_seen_at, revoked_at FROM devices WHERE school_id = ? ORDER BY created_at DESC").all(session.schoolId) as Record<string, unknown>[]).map((r) => ({
    id: r.id,
    name: r.name,
    facilityIds: JSON.parse(r.facility_ids_json as string) as FacilityId[],
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    revoked: Boolean(r.revoked_at),
  }));
}

export function revokeDevice(db: Db, session: Session, id: string) {
  asAdmin(db, session, () => {
    const d = db.prepare("SELECT name FROM devices WHERE id = ? AND school_id = ? AND revoked_at IS NULL").get(id, session.schoolId) as { name: string } | undefined;
    if (!d) throw new HttpError(404, "Device not found.");
    db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").run(Date.now(), id);
    recordAccess(db, session.schoolId, "device.revoked", { actor: session.userName, target: d.name });
  });
}

/**
 * Anonymous doorway counts from an approved device. Accepted fields: the
 * bathroom id and, per event, a direction and an optional time. Nothing that
 * could identify a person is accepted or stored.
 */
export function ingestHardware(db: Db, bearer: string | null, body: unknown) {
  if (!bearer || !bearer.startsWith("rpd_") || bearer.length > 200) throw new HttpError(401, "Missing or invalid device token.");
  const device = db.prepare("SELECT id, school_id, facility_ids_json, revoked_at FROM devices WHERE token_hash = ?").get(sha256(bearer)) as
    | { id: string; school_id: string; facility_ids_json: string; revoked_at: number | null }
    | undefined;
  if (!device || device.revoked_at) throw new HttpError(401, "Missing or invalid device token.");
  const school = getSchool(db, device.school_id);
  if (!school || school.is_demo || school.sim_mode !== "hardware") throw new HttpError(403, "This school does not accept hardware counts.");
  if (!isObj(body)) throw new ValidationError("Request body must be an object");
  const facilityId = oneOf(body, "facilityId", FACILITIES)!;
  const allowed = JSON.parse(device.facility_ids_json) as FacilityId[];
  if (!allowed.includes(facilityId)) throw new HttpError(403, "This device is not approved for that bathroom.");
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
  let applied = 0;
  tx(db, () => {
    loadDirectory(db, school.id);
    updateSchoolAsSystem(db, school.id, (world) => {
      let f = world.sim.facilities[facilityId];
      const cap = world.state.settings.facilityCapacity[facilityId];
      for (const e of events) {
        f = ingestCount(f, e.direction, e.at + world.state.clockOffset, cap);
        applied++;
      }
      return { ...world, sim: { ...world.sim, facilities: { ...world.sim.facilities, [facilityId]: f } } };
    });
    db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(realNow, device.id);
  });
  return { accepted: applied };
}
