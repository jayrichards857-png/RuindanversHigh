-- The building is set up per school: buildings, floors, bathrooms and areas.
-- Every school starts with one building, three floors and seven bathrooms.
-- And: a bathroom pass stops naming the student soon after it ends.

CREATE TABLE buildings (
  school_id TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id        TEXT NOT NULL,
  seq       BIGINT GENERATED ALWAYS AS IDENTITY,
  name      TEXT NOT NULL,
  PRIMARY KEY (school_id, id)
);

-- "number" is how teachers, bathrooms and areas point at a floor. It is unique
-- in the school. "level" is only for the order on the screen.
CREATE TABLE floors (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  number      INTEGER NOT NULL CHECK (number BETWEEN 1 AND 999),
  building_id TEXT NOT NULL,
  level       INTEGER NOT NULL CHECK (level BETWEEN -10 AND 200),
  name        TEXT NOT NULL,
  PRIMARY KEY (school_id, number),
  FOREIGN KEY (school_id, building_id) REFERENCES buildings (school_id, id)
);

-- Shared areas. The list of kinds is short on purpose: bathrooms, changing
-- rooms and locker rooms are not areas, so a camera can't be assigned to one.
CREATE TABLE areas (
  school_id   TEXT NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  seq         BIGINT GENERATED ALWAYS AS IDENTITY,
  kind        TEXT NOT NULL CHECK (kind IN ('hallway', 'stairwell', 'back-hallway', 'entrance', 'cafeteria', 'library', 'gym', 'common')),
  floor       INTEGER NOT NULL,
  name        TEXT NOT NULL,
  capacity    INTEGER CHECK (capacity BETWEEN 1 AND 5000),
  -- Cameras that see different parts of the area are added up. If their views overlap, the highest one counts.
  add_cameras BOOLEAN NOT NULL DEFAULT false,
  removed_at  BIGINT,
  PRIMARY KEY (school_id, id),
  FOREIGN KEY (school_id, floor) REFERENCES floors (school_id, number)
);

-- A bathroom that is gone stays here, so older numbers still have a name.
ALTER TABLE destinations ADD COLUMN removed_at BIGINT;
ALTER TABLE teachers DROP CONSTRAINT teachers_floor_check;

-- The schools that already exist keep the building they had.
INSERT INTO buildings (school_id, id, name) SELECT id, 'main', 'Main building' FROM schools WHERE NOT is_demo;
INSERT INTO floors (school_id, number, building_id, level, name)
  SELECT s.id, f.n, 'main', f.n, f.name FROM schools s, (VALUES (1, 'First floor'), (2, 'Second floor'), (3, 'Third floor')) f (n, name) WHERE NOT s.is_demo;
INSERT INTO areas (school_id, id, kind, floor, name)
  SELECT s.id, a.kind_id || '-' || f.n, a.kind, f.n, f.name || ' ' || a.name
    FROM schools s, (VALUES (1, 'First-floor'), (2, 'Second-floor'), (3, 'Third-floor')) f (n, name), (VALUES ('hall', 'hallway', 'hallway'), ('stairs', 'stairwell', 'stairs')) a (kind_id, kind, name)
   WHERE NOT s.is_demo ORDER BY f.n, a.kind_id;

-- ---------------------------------------------------------------------------
-- No bathroom-visit histories. A day after a bathroom pass ends, the student
-- is taken off it (src/server/bathroom-privacy.ts). The place, the time and the
-- length stay, for counts that name nobody.
-- ---------------------------------------------------------------------------

ALTER TABLE passes ALTER COLUMN student_id DROP NOT NULL;
-- Passes from before this rule are not touched by themselves: erasing can't be
-- undone, so whoever runs the server decides (npm run erase-bathroom-history).
-- Until then no screen shows them.
ALTER TABLE passes ADD COLUMN from_before BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE passes ALTER COLUMN from_before SET DEFAULT false;
CREATE INDEX passes_named ON passes (school_id, destination_id) WHERE student_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['buildings', 'floors', 'areas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_school ON %I TO realpass_app USING (school_id = (SELECT current_school())) WITH CHECK (school_id = (SELECT current_school()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON buildings, floors TO realpass_app;
GRANT SELECT, INSERT, UPDATE ON areas TO realpass_app;
