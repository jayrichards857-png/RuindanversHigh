/**
 * An administrator's changes to the school's building: buildings, floors,
 * bathrooms and shared areas. A change and its place in the change history
 * are saved together.
 */
import { AREA_KIND_IDS, AREA_KINDS, soundsPrivate, type AreaKind } from "@/lib/building";
import { bool, isObj, num, oneOf, str, ValidationError } from "@/lib/commands";
import type { World } from "@/lib/engine";
import { reducer, type Actor } from "@/lib/reducer";
import type { DestinationPolicy } from "@/lib/types";
import { asAdmin, requireRealSchool } from "./accounts";
import { newId, type Session } from "./auth";
import type { Db, Tx } from "./db";
import { HttpError } from "./errors";
import { rosterChanged } from "./repo";
import { updateSchoolAsSystem } from "./schools";

const OPS = ["add-building", "rename-building", "remove-building", "add-floor", "change-floor", "remove-floor", "add-area", "change-area", "remove-area", "add-bathroom", "remove-bathroom"] as const;
const GENDERS = { boys: "Boys'", girls: "Girls'", neutral: "All-gender" } as const;
const NEW_BATHROOM: DestinationPolicy = { timeLimitMin: 8, maxConcurrent: 3, approval: "teacher", status: "available", enabled: true };
const MOST = { buildings: 40, floors: 200, areas: 400, bathrooms: 200 };

/** What to write in the change history, and what else has to change in the school's records. */
interface Done {
  target: string;
  prev?: string;
  next: string;
  world?: (w: World) => World;
  id?: string;
}

export function changeBuilding(db: Db, session: Session, body: unknown) {
  return asAdmin(db, session, async (t) => {
    await requireRealSchool(t);
    if (!isObj(body)) throw new ValidationError("Request body must be an object");
    const op = oneOf(body, "op", OPS)!;
    const done = await apply(t, op, body);
    await rosterChanged(t);
    const actor: Actor = { name: session.userName, role: "Administrator", id: session.userId };
    await updateSchoolAsSystem(t, (w, now) => {
      const next = done.world ? done.world(w) : w;
      return { ...next, state: reducer(next.state, { type: "AUDIT", now, actor, entry: { action: "building.changed", target: done.target, prev: done.prev, next: done.next } }) };
    });
    return { ok: true, id: done.id };
  });
}

const none = async (t: Tx, sql: string, params: unknown[], why: string) => {
  if (await t.one(sql, params)) throw new HttpError(409, why);
};
const notMoreThan = async (t: Tx, table: "buildings" | "floors" | "areas", max: number) => {
  const n = (await t.one<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE school_id = $1`, [t.schoolId]))!.n;
  if (n >= max) throw new HttpError(409, `A school can have up to ${max} ${table}.`);
};

async function apply(t: Tx, op: (typeof OPS)[number], o: Record<string, unknown>): Promise<Done> {
  const school = t.schoolId;
  const name = () => str(o, "name", { min: 1, max: 60 })!;
  const id = () => str(o, "id", { max: 80 })!;
  const building = async (key: string) => (await t.one<{ id: string; name: string }>("SELECT id, name FROM buildings WHERE school_id = $1 AND id = $2", [school, str(o, key, { max: 80 })])) ?? Promise.reject(new HttpError(404, "Building not found."));
  const floor = async (key: string) => (await t.one<{ number: number; name: string; level: number; building_id: string }>("SELECT number, name, level, building_id FROM floors WHERE school_id = $1 AND number = $2", [school, num(o, key, { min: 1, max: 999, int: true })])) ?? Promise.reject(new HttpError(404, "Floor not found."));
  const area = async () => (await t.one<{ id: string; name: string; kind: AreaKind; floor: number; capacity: number | null; add_cameras: boolean }>("SELECT * FROM areas WHERE school_id = $1 AND id = $2 AND removed_at IS NULL", [school, id()])) ?? Promise.reject(new HttpError(404, "Area not found."));
  const publicName = () => {
    const n = name();
    if (soundsPrivate(n)) throw new HttpError(409, "Bathrooms, changing rooms and locker rooms can't be areas, because areas can get a camera. Add a bathroom instead.");
    return n;
  };

  switch (op) {
    case "add-building": {
      await notMoreThan(t, "buildings", MOST.buildings);
      const n = name();
      const bid = newId("bld");
      await t.run("INSERT INTO buildings (school_id, id, name) VALUES ($1, $2, $3)", [school, bid, n]);
      return { target: `Building: ${n}`, next: "Added", id: bid };
    }
    case "rename-building": {
      const b = await building("id");
      const n = name();
      await t.run("UPDATE buildings SET name = $3 WHERE school_id = $1 AND id = $2", [school, b.id, n]);
      return { target: `Building: ${b.name}`, prev: b.name, next: n };
    }
    case "remove-building": {
      const b = await building("id");
      await none(t, "SELECT 1 FROM floors WHERE school_id = $1 AND building_id = $2 LIMIT 1", [school, b.id], `${b.name} still has floors. Remove them first.`);
      await none(t, "SELECT 1 FROM buildings WHERE school_id = $1 HAVING count(*) < 2", [school], "A school needs at least one building.");
      await t.run("DELETE FROM buildings WHERE school_id = $1 AND id = $2", [school, b.id]);
      return { target: `Building: ${b.name}`, next: "Removed" };
    }
    case "add-floor": {
      await notMoreThan(t, "floors", MOST.floors);
      const b = await building("buildingId");
      const n = name();
      const level = num(o, "level", { min: -10, max: 200, int: true })!;
      const number = (await t.one<{ n: number }>("SELECT coalesce(max(number), 0) + 1 AS n FROM floors WHERE school_id = $1", [school]))!.n;
      await t.run("INSERT INTO floors (school_id, number, building_id, level, name) VALUES ($1, $2, $3, $4, $5)", [school, number, b.id, level, n]);
      return { target: `Floor: ${n}`, next: `Added to ${b.name}`, id: String(number) };
    }
    case "change-floor": {
      const f = await floor("number");
      const n = name();
      const level = num(o, "level", { min: -10, max: 200, int: true })!;
      await t.run("UPDATE floors SET name = $3, level = $4 WHERE school_id = $1 AND number = $2", [school, f.number, n, level]);
      return { target: `Floor: ${f.name}`, prev: `${f.name}, level ${f.level}`, next: `${n}, level ${level}` };
    }
    case "remove-floor": {
      const f = await floor("number");
      const on = [school, f.number];
      await none(t, "SELECT 1 FROM destinations WHERE school_id = $1 AND floor = $2 AND removed_at IS NULL LIMIT 1", on, `${f.name} still has bathrooms or other places on it.`);
      await none(t, "SELECT 1 FROM areas WHERE school_id = $1 AND floor = $2 AND removed_at IS NULL LIMIT 1", on, `${f.name} still has areas on it. Remove them first.`);
      await none(t, "SELECT 1 FROM teachers te JOIN memberships m ON m.school_id = te.school_id AND m.teacher_id = te.id AND m.status = 'active' WHERE te.school_id = $1 AND te.floor = $2 LIMIT 1", on, `Some teachers' rooms are on ${f.name}. Move them first (People).`);
      await none(t, "SELECT 1 FROM floors WHERE school_id = $1 HAVING count(*) < 2", [school], "A school needs at least one floor.");
      // Areas that were removed keep their name for older numbers. They move to a floor that stays.
      await t.run("UPDATE areas SET floor = (SELECT min(number) FROM floors WHERE school_id = $1 AND number <> $2) WHERE school_id = $1 AND floor = $2", on);
      await t.run("DELETE FROM floors WHERE school_id = $1 AND number = $2", on);
      return { target: `Floor: ${f.name}`, next: "Removed" };
    }
    case "add-area":
    case "change-area": {
      const old = op === "change-area" ? await area() : null;
      if (!old) await notMoreThan(t, "areas", MOST.areas);
      const n = publicName();
      const kind = old?.kind ?? oneOf(o, "kind", AREA_KIND_IDS)!;
      const f = await floor("floor");
      const capacity = num(o, "capacity", { min: 1, max: 5000, int: true, optional: true }) ?? null;
      const add = bool(o, "addCameras") ?? false;
      const aid = old?.id ?? newId("area");
      if (old) await t.run("UPDATE areas SET name = $3, floor = $4, capacity = $5, add_cameras = $6 WHERE school_id = $1 AND id = $2", [school, aid, n, f.number, capacity, add]);
      else await t.run("INSERT INTO areas (school_id, id, kind, floor, name, capacity, add_cameras) VALUES ($1, $2, $3, $4, $5, $6, $7)", [school, aid, kind, f.number, n, capacity, add]);
      const text = (x: { name: string; capacity: number | null }) => `${x.name}, ${x.capacity ? `crowded at ${x.capacity}` : "no crowd limit"}`;
      return { target: `${AREA_KINDS[kind]}: ${old?.name ?? n}`, prev: old ? text(old) : undefined, next: old ? text({ name: n, capacity }) : `Added on ${f.name}, ${capacity ? `crowded at ${capacity}` : "no crowd limit"}`, id: aid };
    }
    case "remove-area": {
      const a = await area();
      const used = await t.one(
        `SELECT 1 FROM devices d JOIN LATERAL (SELECT config_json FROM camera_configs c WHERE c.school_id = d.school_id AND c.device_id = d.id ORDER BY version DESC LIMIT 1) c ON true
          WHERE d.school_id = $1 AND d.revoked_at IS NULL AND c.config_json @> jsonb_build_object('cameras', jsonb_build_array(jsonb_build_object('zones', jsonb_build_array(jsonb_build_object('areaId', $2::text)))))`,
        [school, a.id],
      );
      if (used) throw new HttpError(409, `A camera still counts for ${a.name}. Change that first (Cameras).`);
      await t.run("UPDATE areas SET removed_at = $3 WHERE school_id = $1 AND id = $2", [school, a.id, Date.now()]);
      return { target: `${AREA_KINDS[a.kind]}: ${a.name}`, next: "Removed" };
    }
    case "add-bathroom": {
      const n = (await t.one<{ n: number }>("SELECT count(*)::int AS n FROM destinations WHERE school_id = $1 AND kind = 'bathroom' AND removed_at IS NULL", [school]))!.n;
      if (n >= MOST.bathrooms) throw new HttpError(409, `A school can have up to ${MOST.bathrooms} bathrooms.`);
      const label = name();
      const gender = oneOf(o, "gender", ["boys", "girls", "neutral"] as const)!;
      const f = await floor("floor");
      const location = str(o, "location", { max: 80, optional: true }) ?? "";
      const capacity = num(o, "capacity", { min: 1, max: 50, int: true })!;
      const bid = newId("bath");
      await t.run("INSERT INTO destinations (school_id, id, name, short_name, kind, floor, location, gender, facility_id) VALUES ($1, $2, $3, $3, 'bathroom', $4, $5, $6, $2)", [school, bid, label, f.number, location, gender]);
      return {
        target: `Bathroom: ${label}`,
        next: `Added on ${f.name} (${GENDERS[gender].toLowerCase()}, for ${capacity})`,
        id: bid,
        world: (w) => ({ ...w, state: { ...w.state, settings: { ...w.state.settings, policies: { ...w.state.settings.policies, [bid]: { ...NEW_BATHROOM } }, facilityCapacity: { ...w.state.settings.facilityCapacity, [bid]: capacity } } } }),
      };
    }
    case "remove-bathroom": {
      const b = await t.one<{ id: string; name: string }>("SELECT id, name FROM destinations WHERE school_id = $1 AND id = $2 AND kind = 'bathroom' AND removed_at IS NULL", [school, id()]);
      if (!b) throw new HttpError(404, "Bathroom not found.");
      await none(t, "SELECT 1 FROM devices WHERE school_id = $1 AND revoked_at IS NULL AND facility_ids_json ? $2 LIMIT 1", [school, b.id], `A doorway sensor still counts at ${b.name}. Remove the sensor first.`);
      await none(t, "SELECT 1 FROM passes WHERE school_id = $1 AND destination_id = $2 AND status IN ('active', 'pending') LIMIT 1", [school, b.id], `Someone has a pass to ${b.name} right now. Try again when it has ended.`);
      await t.run("UPDATE destinations SET removed_at = $3 WHERE school_id = $1 AND id = $2", [school, b.id, Date.now()]);
      const without = <T>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== b.id));
      return {
        target: `Bathroom: ${b.name}`,
        next: "Removed. Older numbers keep its name.",
        world: (w) => ({
          state: { ...w.state, settings: { ...w.state.settings, policies: without(w.state.settings.policies), facilityCapacity: without(w.state.settings.facilityCapacity) }, checks: without(w.state.checks ?? {}) },
          sim: { ...w.sim, facilities: without(w.sim.facilities) },
        }),
      };
    }
  }
}
