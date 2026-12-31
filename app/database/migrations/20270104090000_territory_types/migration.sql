-- Territory types a congregation creates, expand step. No territory, attribution or surveyed entrance is lost, and no
-- type a congregation used disappears.
--
-- 1. What a type now holds: its letter, its loan length, and its entrance in the building survey.
-- 2. The type of each territory, and of each entrance surveyed for a type of the congregation, by foreign key.
-- 3. The backfill. Hotels and universities become types of the congregation, removed where nothing used them. A
--    laundromat type is created only where laundromats were surveyed.
-- 4. Triggers that keep the old values and the foreign keys in step, so that territories and surveys saved by the code
--    running before this migration get their type. That code can't save its territory settings where a type was
--    removed: it refuses, and nothing is lost.
--
-- New code writes a type by its foreign key, and "BuildingEntrance"."kind" only for homes and businesses. A later
-- migration drops "Territory"."type". "BuildingEntrance"."kind" stays, and so must its trigger as long as new code
-- leaves it out for the types of a congregation.
--
-- "TerritoryKind"."key" holds the names the client gives the enum ('Hotel'), the old columns its stored values ('hotel').

-- 1. What a type holds.
ALTER TABLE "TerritoryKind"
  ADD COLUMN "letter" TEXT,
  ADD COLUMN "durationDays" INTEGER NOT NULL DEFAULT 120,
  ADD COLUMN "isSurveyed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "entranceName" TEXT;

-- 2. The foreign keys, never across congregations. RESTRICT: removing a type is the app's to do, step by step.
ALTER TABLE "Territory" ADD COLUMN "kindId" INTEGER;
ALTER TABLE "BuildingEntrance" ADD COLUMN "territoryKindId" INTEGER;

-- The old value of a type. One the enum has no value for reads as 'campus': code that knows only the enum never takes
-- it for homes or businesses.
CREATE FUNCTION "territory_kind_legacy_type"(kind_key TEXT) RETURNS "TerritoryKindKey" LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE kind_key
    WHEN 'Classical' THEN 'doors-to-doors'
    WHEN 'Commerces' THEN 'commerces'
    WHEN 'Phone' THEN 'phones'
    WHEN 'Hotel' THEN 'hotel'
    ELSE 'campus'
  END)::"TerritoryKindKey"
$$;

CREATE FUNCTION "territory_kind_legacy_entrance"(kind_key TEXT) RETURNS "EntranceKind" LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE kind_key
    WHEN 'Hotel' THEN 'hotel'
    WHEN 'Laundromat' THEN 'laundromat'
    ELSE 'campus'
  END)::"EntranceKind"
$$;

-- What a type written without a letter gets: a letter of its own, or two if another type took it. Code from before this migration writes types so.
CREATE FUNCTION "territory_kind_defaults"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base TEXT;
BEGIN
  IF NEW."letter" IS NOT NULL THEN
    RETURN NEW;
  END IF;
  base := CASE NEW."key"
    WHEN 'Classical' THEN 'D'
    WHEN 'Commerces' THEN 'C'
    WHEN 'Phone' THEN 'P'
    WHEN 'Hotel' THEN 'H'
    WHEN 'Univ' THEN 'U'
    WHEN 'Laundromat' THEN 'L'
    ELSE 'X'
  END;
  SELECT candidate INTO NEW."letter"
  FROM (
    SELECT base AS candidate, 0 AS rank
    UNION ALL
    SELECT base || chr(64 + n), n FROM generate_series(1, 26) AS n
  ) AS candidates
  WHERE NOT EXISTS (
    SELECT 1 FROM "TerritoryKind" k
    WHERE k."congregationId" = NEW."congregationId" AND k."letter" = candidate AND k."key" <> NEW."key"
  )
  ORDER BY rank
  LIMIT 1;
  IF NEW."key" = 'Phone' THEN
    NEW."durationDays" := 14;
  END IF;
  IF NEW."key" IN ('Hotel', 'Univ', 'Laundromat') THEN
    NEW."isBuiltIn" := false;
    NEW."isSurveyed" := true;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "TerritoryKind_defaults" BEFORE INSERT ON "TerritoryKind"
  FOR EACH ROW EXECUTE FUNCTION "territory_kind_defaults"();

-- The type of a congregation by its key, created when missing: code from before this migration still offers hotels and
-- universities where their type was removed.
CREATE FUNCTION "territory_kind_id"(kind_key TEXT, congregation INTEGER) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE
  found_id INTEGER;
BEGIN
  SELECT "id" INTO found_id FROM "TerritoryKind" WHERE "key" = kind_key AND "congregationId" = congregation;
  IF found_id IS NULL THEN
    INSERT INTO "TerritoryKind" ("key", "congregationId", "updatedAt")
    VALUES (kind_key, congregation, CURRENT_TIMESTAMP)
    ON CONFLICT ("key", "congregationId") DO NOTHING;
    SELECT "id" INTO found_id FROM "TerritoryKind" WHERE "key" = kind_key AND "congregationId" = congregation;
  END IF;
  RETURN found_id;
END;
$$;

CREATE FUNCTION "territory_kind_key_of"(type "TerritoryKindKey") RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE type::text
    WHEN 'commerces' THEN 'Commerces'
    WHEN 'phones' THEN 'Phone'
    WHEN 'hotel' THEN 'Hotel'
    WHEN 'campus' THEN 'Univ'
    ELSE 'Classical'
  END
$$;

-- Null for homes and businesses, which belong to built-in types.
CREATE FUNCTION "entrance_kind_key_of"(kind "EntranceKind") RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE kind::text
    WHEN 'hotel' THEN 'Hotel'
    WHEN 'campus' THEN 'Univ'
    WHEN 'laundromat' THEN 'Laundromat'
  END
$$;

-- 3. The backfill.
UPDATE "TerritoryKind" SET
  "letter" = CASE "key"
    WHEN 'Classical' THEN 'D'
    WHEN 'Commerces' THEN 'C'
    WHEN 'Phone' THEN 'P'
    WHEN 'Hotel' THEN 'H'
    WHEN 'Univ' THEN 'U'
    WHEN 'Laundromat' THEN 'L'
    -- No such type exists: this only keeps a row nobody foresaw from stopping the migration.
    ELSE 'X' || chr((65 + "id" % 26)::int)
  END,
  "isBuiltIn" = "key" IN ('Classical', 'Commerces', 'Phone'),
  "isSurveyed" = "key" NOT IN ('Classical', 'Commerces', 'Phone');

UPDATE "Territory" SET "kindId" = "territory_kind_id"("territory_kind_key_of"("type"), "congregationId");

UPDATE "BuildingEntrance"
SET "territoryKindId" = "territory_kind_id"("entrance_kind_key_of"("kind"), "congregationId")
WHERE "kind"::text IN ('hotel', 'campus', 'laundromat');

DELETE FROM "TerritoryKind" k
WHERE k."key" IN ('Hotel', 'Univ')
  AND NOT EXISTS (SELECT 1 FROM "Territory" t WHERE t."kindId" = k."id")
  AND NOT EXISTS (SELECT 1 FROM "BuildingEntrance" e WHERE e."territoryKindId" = k."id");

-- Every congregation has the built-in types: one created before types had rows of their own may lack some.
INSERT INTO "TerritoryKind" ("key", "congregationId", "updatedAt")
SELECT built_in."key", c."id", CURRENT_TIMESTAMP
FROM "Congregation" c CROSS JOIN (VALUES ('Classical'), ('Commerces'), ('Phone')) AS built_in("key")
ON CONFLICT ("key", "congregationId") DO NOTHING;

-- The loan length each type has today, read as the app reads it: a setting that is no positive number counts for
-- nothing, and the old setting in months holds until the one in days is saved.
UPDATE "TerritoryKind" k SET "durationDays" = COALESCE(
  (SELECT NULLIF(s."value"::int, 0) FROM "Setting" s
   WHERE s."congregationId" = k."congregationId" AND s."value" ~ '^[0-9]{1,5}$'
     AND s."key" = CASE k."key"
       WHEN 'Phone' THEN 'attribution-phone-duration-days'
       WHEN 'Commerces' THEN 'attribution-commerce-duration-days'
       ELSE 'attribution-default-duration-days'
     END),
  (SELECT NULLIF(s."value"::int, 0) * 30 FROM "Setting" s
   WHERE s."congregationId" = k."congregationId" AND s."value" ~ '^[0-9]{1,3}$'
     AND s."key" = 'attribution-default-duration-months' AND k."key" NOT IN ('Phone', 'Commerces')),
  CASE k."key" WHEN 'Phone' THEN 14 ELSE 120 END
);

ALTER TABLE "TerritoryKind" ALTER COLUMN "letter" SET NOT NULL;
ALTER TABLE "Territory" ALTER COLUMN "kindId" SET NOT NULL;

CREATE UNIQUE INDEX "TerritoryKind_letter_congregationId_key" ON "TerritoryKind"("letter", "congregationId");
CREATE INDEX "Territory_kindId_idx" ON "Territory"("kindId");
CREATE INDEX "BuildingEntrance_territoryKindId_idx" ON "BuildingEntrance"("territoryKindId");

ALTER TABLE "TerritoryKind"
  ADD CONSTRAINT "TerritoryKind_letter_check" CHECK ("letter" ~ '^[A-Z]{1,2}$'),
  ADD CONSTRAINT "TerritoryKind_durationDays_check" CHECK ("durationDays" > 0),
  -- The territories of a type made by entrance are made from its own entrance: without one it could hold nothing.
  ADD CONSTRAINT "TerritoryKind_isSurveyed_check" CHECK ("isBuiltIn" OR "isSurveyed" OR "mode" = 'zone');

-- An entrance is a home, a business, or that of a type of the congregation, never two of them.
ALTER TABLE "BuildingEntrance" ADD CONSTRAINT "BuildingEntrance_kind_check"
  CHECK (("territoryKindId" IS NULL) = ("kind" IN ('residential', 'commerce')));

ALTER TABLE "Territory" ADD CONSTRAINT "Territory_kindId_congregationId_fkey"
  FOREIGN KEY ("kindId", "congregationId") REFERENCES "TerritoryKind"("id", "congregationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BuildingEntrance" ADD CONSTRAINT "BuildingEntrance_territoryKindId_congregationId_fkey"
  FOREIGN KEY ("territoryKindId", "congregationId") REFERENCES "TerritoryKind"("id", "congregationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. The triggers. The foreign key wins when a write gives both.
CREATE FUNCTION "territory_kind_in_step"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kindId" IS NULL
    OR (TG_OP = 'UPDATE' AND NEW."kindId" = OLD."kindId" AND NEW."type" <> OLD."type") THEN
    NEW."kindId" := "territory_kind_id"("territory_kind_key_of"(NEW."type"), NEW."congregationId");
  ELSE
    SELECT "territory_kind_legacy_type"(k."key") INTO NEW."type" FROM "TerritoryKind" k WHERE k."id" = NEW."kindId";
    -- A type that isn't there is the foreign key's to refuse, by its own name.
    NEW."type" := COALESCE(NEW."type", 'campus');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Territory_kind_in_step" BEFORE INSERT OR UPDATE OF "type", "kindId" ON "Territory"
  FOR EACH ROW EXECUTE FUNCTION "territory_kind_in_step"();

CREATE FUNCTION "entrance_kind_in_step"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."territoryKindId" IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW."territoryKindId" IS DISTINCT FROM OLD."territoryKindId") THEN
    SELECT "territory_kind_legacy_entrance"(k."key") INTO NEW."kind"
    FROM "TerritoryKind" k WHERE k."id" = NEW."territoryKindId";
    NEW."kind" := COALESCE(NEW."kind", 'campus');
  ELSIF TG_OP = 'INSERT' OR NEW."kind" <> OLD."kind" THEN
    NEW."territoryKindId" := CASE WHEN "entrance_kind_key_of"(NEW."kind") IS NOT NULL
      THEN "territory_kind_id"("entrance_kind_key_of"(NEW."kind"), NEW."congregationId") END;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BuildingEntrance_kind_in_step" BEFORE INSERT OR UPDATE OF "kind", "territoryKindId" ON "BuildingEntrance"
  FOR EACH ROW EXECUTE FUNCTION "entrance_kind_in_step"();
