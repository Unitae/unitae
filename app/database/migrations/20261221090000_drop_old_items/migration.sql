-- PR 9e-2: the old programme tables go. Nothing reads or writes them since 9e-1, and no user sees a change: every
-- item and template item already lives in a schedule (and a schedule template), which the catch-ups below complete the
-- way eventScheduleId and ensureKindScheduleTemplate complete a new one. What they cannot place (an item with no kind
-- to file it under, a part of a freeform type) stops the migration: nothing is guessed, nothing deleted.
-- Dropped: TemplatePart, TemplateServicePart, EventPart, EventServicePart, their allowed-role tables, TemplatePartRoom,
-- TemplateResponsible; Event.status; the type's weekDay / isRecurring / startTime / endTime / generatedUntil; the items'
-- legacy keys; TemplateItem.templateId; the mirror triggers and functions. Rewritten: template_item_room,
-- schedule_template_room_for, merge_part_copies, merge_template_item_copies (for the rows 9e-1 writes, the same; a
-- template item written by an older image keeps its type's templateId in the copies' grouping, so merge_template_item_copies
-- now groups a schedule template shared by two types as one). Constraints: TemplateItem.scheduleTemplateId and
-- Item.scheduleId NOT NULL; a template item goes with its schedule template (ON DELETE CASCADE, D11).
-- Not replicated: the board documents following a schedule template made here (followLinkedScheduleTemplate). The
-- catch-up makes one only where catch_up_schedules left a type without one, which 9e-1 writers never do; the restore
-- (ensureKindScheduleTemplate) does follow it, so the two differ on that case alone.
-- The catch-ups are system writes: `app.system_content` is on, so no untouched event is marked by them. Idempotent.

-- 1. Pending notices still naming an old row name its item, one last time (as name_items_in_notices does).
UPDATE "NotificationEvent" AS n
SET "entityType" = 'Item',
    "entityId" = i."id",
    "debounceKey" = 'Item:' || i."id" || substring(n."debounceKey" FROM length('EventPart:' || n."entityId") + 1)
FROM "Item" AS i
WHERE n."status" = 'pending'
  AND n."entityType" = 'EventPart'
  AND i."legacyPartId" = n."entityId"
  AND i."congregationId" = n."congregationId";

UPDATE "NotificationEvent" AS n
SET "entityType" = 'Item',
    "entityId" = i."id",
    "debounceKey" = 'Item:' || i."id" || substring(n."debounceKey" FROM length('EventServicePart:' || n."entityId") + 1)
FROM "Item" AS i
WHERE n."status" = 'pending'
  AND n."entityType" = 'EventServicePart'
  AND i."legacyServiceId" = n."entityId"
  AND i."congregationId" = n."congregationId";

SET LOCAL app.system_content = 'on';

-- 2. Items without a schedule. Kind: the legacy key of the old row it mirrors (a part is a programme, a duty a duty),
--    else its template item's (no key: a part; a key: a duty). Nothing else says a kind, so an item with neither stops.
CREATE TEMP TABLE "catch_up_items" AS
SELECT i."id", i."eventId", i."congregationId",
  CASE
    WHEN i."legacyServiceId" IS NOT NULL THEN 'duty'
    WHEN i."legacyPartId" IS NOT NULL THEN 'programme'
    WHEN ti."key" IS NOT NULL THEN 'duty'
    WHEN ti."id" IS NOT NULL THEN 'programme'
  END AS "kind"
FROM "Item" AS i
LEFT JOIN "TemplateItem" AS ti ON ti."id" = i."templateItemId"
WHERE i."scheduleId" IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "catch_up_items" WHERE "kind" IS NULL) THEN
    RAISE EXCEPTION 'PR 9e-2 stopped: an item without a schedule has neither a legacy key nor a template item to tell its kind';
  END IF;
END
$$;

-- 2a. The event's schedule of each kind it lacks, made as eventScheduleId makes one: from its template's first schedule
--     template of that kind (link order, then id), else none with the catalogue's key; a draft. Its name and key are the
--     template's, the label check never both.
INSERT INTO "Schedule" ("eventId", "scheduleTemplateId", "name", "key", "kind", "order", "status", "congregationId", "updatedAt")
SELECT need."eventId", target."id", target."name",
  CASE WHEN target."id" IS NOT NULL THEN target."key" WHEN need."kind" = 'programme' THEN 'programme' ELSE 'services' END,
  need."kind", CASE WHEN need."kind" = 'programme' THEN 0 ELSE 1 END, 'draft', need."congregationId", CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT c."eventId", c."kind", c."congregationId", event."templateId"
  FROM "catch_up_items" AS c
  JOIN "Event" AS event ON event."id" = c."eventId"
  WHERE NOT EXISTS (SELECT 1 FROM "Schedule" AS s WHERE s."eventId" = c."eventId" AND s."kind" = c."kind")
) AS need
LEFT JOIN LATERAL (
  SELECT st."id", st."name", st."key"
  FROM "EventKindScheduleTemplate" AS link
  JOIN "ScheduleTemplate" AS st ON st."id" = link."scheduleTemplateId" AND st."kind" = need."kind"
  WHERE link."eventKindId" = need."templateId"
  ORDER BY link."order", st."id"
  LIMIT 1
) AS target ON true;

-- 2b. The items join the schedule of their kind (the event's first, as findEventSchedule takes it).
UPDATE "Item" AS i
SET "scheduleId" = chosen."scheduleId"
FROM (
  SELECT c."id" AS "itemId", (
    SELECT s."id" FROM "Schedule" AS s
    WHERE s."eventId" = c."eventId" AND s."kind" = c."kind"
    ORDER BY s."order", s."id"
    LIMIT 1
  ) AS "scheduleId"
  FROM "catch_up_items" AS c
) AS chosen
WHERE i."id" = chosen."itemId" AND i."scheduleId" IS NULL AND chosen."scheduleId" IS NOT NULL;

DROP TABLE "catch_up_items";

-- 3. Template items without a schedule template. Kind: a part is a programme, a duty (a key) a duty. A freeform type
--    holds none (ensureKindScheduleTemplate refuses it): a part of one stops the migration.
CREATE TEMP TABLE "catch_up_template_items" AS
SELECT ti."id", ti."templateId", ti."congregationId",
  CASE WHEN ti."key" IS NULL THEN 'programme' ELSE 'duty' END AS "kind"
FROM "TemplateItem" AS ti
WHERE ti."scheduleTemplateId" IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "catch_up_template_items" AS c
    LEFT JOIN "EventTemplate" AS t ON t."id" = c."templateId"
    WHERE c."templateId" IS NULL OR t."key" = 'freeform'
  ) THEN
    RAISE EXCEPTION 'PR 9e-2 stopped: a template item without a schedule template belongs to no type that holds schedule templates';
  END IF;
END
$$;

-- 3a. The type's first schedule template of each kind it lacks, made as ensureKindScheduleTemplate makes one: named for a
--     programme after the type, a duty unnamed (the catalogue's key), with no responsible, linked at the kind's order.
CREATE TEMP TABLE "catch_up_kinds" AS
SELECT DISTINCT c."templateId", c."kind", c."congregationId",
  nextval(pg_get_serial_sequence('"ScheduleTemplate"', 'id')) AS "scheduleTemplateId"
FROM "catch_up_template_items" AS c
WHERE NOT EXISTS (
  SELECT 1 FROM "EventKindScheduleTemplate" AS link
  JOIN "ScheduleTemplate" AS st ON st."id" = link."scheduleTemplateId"
  WHERE link."eventKindId" = c."templateId" AND st."kind" = c."kind"
);

INSERT INTO "ScheduleTemplate" ("id", "name", "key", "kind", "congregationId", "updatedAt")
SELECT k."scheduleTemplateId",
  CASE WHEN k."kind" = 'programme' THEN t."name" END,
  CASE WHEN k."kind" = 'programme' THEN NULL ELSE 'services' END,
  k."kind", k."congregationId", CURRENT_TIMESTAMP
FROM "catch_up_kinds" AS k
JOIN "EventTemplate" AS t ON t."id" = k."templateId";

INSERT INTO "EventKindScheduleTemplate" ("eventKindId", "scheduleTemplateId", "order", "congregationId")
SELECT k."templateId", k."scheduleTemplateId", CASE WHEN k."kind" = 'programme' THEN 0 ELSE 1 END, k."congregationId"
FROM "catch_up_kinds" AS k;

DROP TABLE "catch_up_kinds";

-- 3b. The template items join their type's first schedule template of their kind.
UPDATE "TemplateItem" AS ti
SET "scheduleTemplateId" = target."id"
FROM "catch_up_template_items" AS c
JOIN LATERAL (
  SELECT st."id"
  FROM "EventKindScheduleTemplate" AS link
  JOIN "ScheduleTemplate" AS st ON st."id" = link."scheduleTemplateId" AND st."kind" = c."kind"
  WHERE link."eventKindId" = c."templateId"
  ORDER BY link."order", st."id"
  LIMIT 1
) AS target ON true
WHERE ti."id" = c."id" AND ti."scheduleTemplateId" IS NULL;

DROP TABLE "catch_up_template_items";

SET LOCAL app.system_content = '';

-- 4. Constraints that name what goes: the owner check (a template item needs a template or a schedule template, now
--    always the latter), the legacy checks, and the old templateId foreign key goes with its column.
ALTER TABLE "TemplateItem" DROP CONSTRAINT IF EXISTS "TemplateItem_owner_check";
ALTER TABLE "TemplateItem" DROP CONSTRAINT IF EXISTS "TemplateItem_legacy_check";
ALTER TABLE "Item" DROP CONSTRAINT IF EXISTS "Item_legacy_check";

-- 5. Triggers that name what goes: the mirrors of the old tables (the previous image's writes reach the items through
--    them, and their rollout is over), and the old part's room trigger. The functions go after the tables (7).
DROP TRIGGER IF EXISTS "EventPart_mirror" ON "EventPart";
DROP TRIGGER IF EXISTS "EventPartAllowedRole_mirror" ON "EventPartAllowedRole";
DROP TRIGGER IF EXISTS "EventServicePart_mirror" ON "EventServicePart";
DROP TRIGGER IF EXISTS "EventServicePartAllowedRole_mirror" ON "EventServicePartAllowedRole";
DROP TRIGGER IF EXISTS "TemplatePart_mirror" ON "TemplatePart";
DROP TRIGGER IF EXISTS "TemplatePart_room" ON "TemplatePart";
DROP TRIGGER IF EXISTS "TemplatePartAllowedRole_mirror" ON "TemplatePartAllowedRole";
DROP TRIGGER IF EXISTS "TemplatePartRoom_mirror" ON "TemplatePartRoom";
DROP TRIGGER IF EXISTS "TemplateServicePart_mirror" ON "TemplateServicePart";
DROP TRIGGER IF EXISTS "TemplateServicePartAllowedRole_mirror" ON "TemplateServicePartAllowedRole";

-- 6. The surviving functions, without what goes. Same behaviour for the rows 9e-1 writes: no legacy key, and a template
--    item's rooms are its own. A duty never holds rooms, as before.
CREATE OR REPLACE FUNCTION "template_item_room"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE room_id int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."scheduleTemplateId" IS NOT NULL THEN
      -- Its rows go first: the cascade that would remove them comes after this trigger.
      DELETE FROM "TemplateItemRoom" WHERE "templateItemId" = OLD."id";
      PERFORM "prune_schedule_template_rooms"(OLD."scheduleTemplateId");
    END IF;
    RETURN OLD;
  END IF;
  -- A move or a removal from the programme is done here, at once: the rows are reset to the new template's main room
  -- (or none, for a duty or a template of another sort).
  IF NOT EXISTS (SELECT 1 FROM "ScheduleTemplate" WHERE "id" = NEW."scheduleTemplateId" AND "kind" = 'programme') THEN
    DELETE FROM "TemplateItemRoom" WHERE "templateItemId" = NEW."id";
  ELSIF TG_OP = 'UPDATE' AND OLD."scheduleTemplateId" IS NOT NULL AND OLD."scheduleTemplateId" IS DISTINCT FROM NEW."scheduleTemplateId" THEN
    -- Moved to another template: its rooms were the old template's; it starts in the new one's main room.
    DELETE FROM "TemplateItemRoom" WHERE "templateItemId" = NEW."id";
    INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
      VALUES (NEW."id", "schedule_template_main_room"(NEW."scheduleTemplateId", NEW."congregationId"), NEW."congregationId")
      ON CONFLICT DO NOTHING;
  ELSIF NOT EXISTS (SELECT 1 FROM "TemplateItemRoom" WHERE "templateItemId" = NEW."id") THEN
    -- A writer that knows no rooms: its track (if any) names one; none is the main room. A part in another room is in
    -- parallel: held in the main room too.
    room_id := "schedule_template_room_for"(NEW."scheduleTemplateId", NEW."track", NEW."trackOrder", NEW."congregationId");
    INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
      VALUES (NEW."id", room_id, NEW."congregationId") ON CONFLICT DO NOTHING;
    INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
      VALUES (NEW."id", "schedule_template_main_room"(NEW."scheduleTemplateId", NEW."congregationId"), NEW."congregationId")
      ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."scheduleTemplateId" IS DISTINCT FROM NEW."scheduleTemplateId" AND OLD."scheduleTemplateId" IS NOT NULL THEN
    PERFORM "prune_schedule_template_rooms"(OLD."scheduleTemplateId");
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "schedule_template_room_for"(template_id integer, track text, track_order integer, congregation_id integer, rename_main boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE main_id int; main_name text; room_id int;
BEGIN
  main_id := "schedule_template_main_room"(template_id, congregation_id);
  IF track = '' THEN RETURN main_id; END IF;
  SELECT "id" INTO room_id FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = template_id AND "name" = track;
  IF room_id = main_id THEN RETURN main_id; END IF;
  SELECT "name" INTO main_name FROM "ScheduleTemplateRoom" WHERE "id" = main_id;
  -- The main room: the editor's main hall (room order 1), or its parts all renamed at once (`rename_main`), renamed
  -- with it; or the first room named while it has none, for a part without a room order (a room order other than 1
  -- says it is not the main room: an older archive restores an editor's second hall before its main one).
  IF track_order = 1 OR rename_main OR (track_order IS NULL AND main_name IS NULL AND NOT EXISTS (SELECT 1 FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = template_id AND "id" <> main_id)) THEN
    IF room_id IS NOT NULL THEN
      -- Another room carries the name: its items join the main room, and it goes.
      UPDATE "TemplateItemRoom" l SET "roomId" = main_id WHERE l."roomId" = room_id
        AND NOT EXISTS (SELECT 1 FROM "TemplateItemRoom" o WHERE o."roomId" = main_id AND o."templateItemId" = l."templateItemId");
      DELETE FROM "ScheduleTemplateRoom" WHERE "id" = room_id;
    END IF;
    BEGIN
      UPDATE "ScheduleTemplateRoom" SET "name" = track, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = main_id AND "name" IS DISTINCT FROM track;
    EXCEPTION WHEN unique_violation THEN
      -- Another writer gave that name to another room at the same moment: the part is in the main room all the
      -- same, which keeps its name rather than failing the write.
      NULL;
    END;
    RETURN main_id;
  END IF;
  IF room_id IS NOT NULL THEN RETURN room_id; END IF;
  -- A new room, last in order; a second writer creating it at the same moment finds it instead of failing.
  INSERT INTO "ScheduleTemplateRoom" ("name", "order", "scheduleTemplateId", "congregationId", "updatedAt")
    VALUES (track, (SELECT COALESCE(MAX("order"), 0) + 1 FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = template_id), template_id, congregation_id, CURRENT_TIMESTAMP)
    ON CONFLICT ("scheduleTemplateId", "name") DO NOTHING;
  SELECT "id" INTO room_id FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = template_id AND "name" = track;
  RETURN room_id;
END
$$;

-- 6b. merge_part_copies and merge_template_item_copies, without the old rows and the templateId grouping (the rows
--     of 9e-1 carry no templateId, so the grouping is unchanged for them).
CREATE OR REPLACE FUNCTION merge_part_copies(congregation_id integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE merged int;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS "merge_part_pairs" (
    "copy_id" int PRIMARY KEY, "survivor_id" int NOT NULL, "room_id" int NOT NULL, "same_order" boolean NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM "merge_part_pairs";

  -- A copy: one row, outside the main room. Its part: the item beside it (same programme, section and name, written in
  -- a room, by its track, whether or not it has a place) whose one row is in the main room, at the same order. Copies
  -- from before R2 came from a template part per room, each with its own order: theirs is the part's only main-room
  -- copy of that name in that section, else none (a part merged already still counts, so a second run, a restore's,
  -- never finds a part a first run did not). A part for everyone (no track) is never one. A room's key is null outside
  -- the main room: compared null-safely.
  WITH "single" AS (
    SELECT i."id", i."scheduleId", i."section", i."order", i."name", min(l."roomId") AS "roomId",
      bool_or(r."key" IS NOT DISTINCT FROM 'main') AS "inMain", count(*) AS "rows"
    FROM "Item" i
    JOIN "Schedule" s ON s."id" = i."scheduleId" AND s."kind" = 'programme'
    JOIN "ItemRoom" l ON l."itemId" = i."id"
    JOIN "ScheduleRoom" r ON r."id" = l."roomId"
    WHERE coalesce(i."track", '') <> '' AND (congregation_id IS NULL OR i."congregationId" = congregation_id)
    GROUP BY i."id"
  )
  INSERT INTO "merge_part_pairs" ("copy_id", "survivor_id", "room_id", "same_order")
  SELECT DISTINCT ON (c."id") c."id", p."id", c."roomId", p."order" = c."order"
  FROM "single" c
  JOIN "single" p ON p."scheduleId" = c."scheduleId" AND p."section" = c."section" AND p."name" = c."name"
    AND p."id" <> c."id"
  WHERE c."rows" = 1 AND NOT c."inMain" AND p."rows" = 1 AND p."inMain"
    AND (p."order" = c."order" OR (
      SELECT count(*) FROM "single" q
      WHERE q."scheduleId" = c."scheduleId" AND q."section" = c."section" AND q."name" = c."name" AND q."inMain"
    ) = 1)
  ORDER BY c."id", (p."order" = c."order") DESC, p."id";

  -- Two items of one room joining one part (a part of its own there beside its copy, the same name): the one at its
  -- order is its copy; with none, or several, at its order, they all stay. A part never holds a room twice.
  DELETE FROM "merge_part_pairs" m
  USING (
    SELECT "survivor_id", "room_id", count(*) AS "n", count(*) FILTER (WHERE "same_order") AS "at_order"
    FROM "merge_part_pairs" GROUP BY "survivor_id", "room_id"
  ) g
  WHERE g."survivor_id" = m."survivor_id" AND g."room_id" = m."room_id" AND g."n" > 1
    AND NOT (g."at_order" = 1 AND m."same_order");

  -- 2. Each copy's row goes to its part, with its people and conflict. The pairs above never give a part a room it
  -- holds (its one row is in the main room, a copy's never is, one copy per room); the guard keeps it so.
  UPDATE "ItemRoom" l SET "itemId" = m."survivor_id", "updatedAt" = CURRENT_TIMESTAMP
  FROM "merge_part_pairs" m
  WHERE l."itemId" = m."copy_id"
    AND NOT EXISTS (SELECT 1 FROM "ItemRoom" o WHERE o."itemId" = m."survivor_id" AND o."roomId" = l."roomId");

  -- 3. A notice still waiting for a copy now points at its part: its entity and its debounce key (« Item:<id>:… »).
  UPDATE "NotificationEvent" n SET
    "entityId" = m."survivor_id",
    "debounceKey" = 'Item:' || m."survivor_id" || substr(n."debounceKey", length('Item:' || m."copy_id") + 1),
    "updatedAt" = CURRENT_TIMESTAMP
  FROM "merge_part_pairs" m
  WHERE n."entityType" = 'Item' AND n."entityId" = m."copy_id" AND n."status" = 'pending'
    AND n."debounceKey" LIKE 'Item:' || m."copy_id" || ':%'
    AND NOT EXISTS (SELECT 1 FROM "ItemRoom" l WHERE l."itemId" = m."copy_id");

  -- 4. The copies, now without a row, go (the check keeps one whose row did not move, which the pairs never leave).
  DELETE FROM "merge_part_pairs" m WHERE EXISTS (SELECT 1 FROM "ItemRoom" l WHERE l."itemId" = m."copy_id");
  SELECT count(*) INTO merged FROM "merge_part_pairs";
  DELETE FROM "Item" i USING "merge_part_pairs" m WHERE i."id" = m."copy_id";

  -- 5. The board and the calendar feed read a part's updatedAt.
  UPDATE "Item" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "id" IN (SELECT "survivor_id" FROM "merge_part_pairs");
  RETURN merged;
END
$function$;

CREATE OR REPLACE FUNCTION merge_template_item_copies(congregation_id integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE merged int;
BEGIN
  CREATE TEMP TABLE "template_item_copies" ON COMMIT DROP AS
    WITH own AS (
      SELECT DISTINCT ON (ti."id") ti."id", ti."scheduleTemplateId", ti."section", ti."name",
        ti."order", ti."congregationId", l."roomId", r."key"
      FROM "TemplateItem" ti
      JOIN "ScheduleTemplate" st ON st."id" = ti."scheduleTemplateId" AND st."kind" = 'programme'
      JOIN "TemplateItemRoom" l ON l."templateItemId" = ti."id"
      JOIN "ScheduleTemplateRoom" r ON r."id" = l."roomId"
      WHERE ti."track" <> '' AND (congregation_id IS NULL OR ti."congregationId" = congregation_id)
      ORDER BY ti."id", (r."key" = 'main') IS TRUE, r."order"
    ),
    placed AS (
      SELECT o.*,
        row_number() OVER (
          PARTITION BY o."scheduleTemplateId", o."section", o."name", o."roomId"
          ORDER BY o."order", o."id"
        ) AS rank
      FROM own o
    )
    SELECT p."id", p."scheduleTemplateId" AS template_id, p."roomId" AS room_id, p."congregationId",
      first_value(p."id") OVER (
        PARTITION BY p."scheduleTemplateId", p."section", p."name", p.rank
        ORDER BY (p."key" = 'main') IS TRUE DESC, p."id"
      ) AS kept
    FROM placed p;

  -- The kept item is held in every room of its copies, and in the main room.
  INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
    SELECT DISTINCT c.kept, c.room_id, c."congregationId" FROM "template_item_copies" c
    ON CONFLICT DO NOTHING;
  INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
    SELECT DISTINCT c.kept, r."id", c."congregationId"
    FROM "template_item_copies" c
    JOIN "ScheduleTemplateRoom" r ON r."scheduleTemplateId" = c.template_id AND r."key" = 'main'
    ON CONFLICT DO NOTHING;

  -- What pointed at a copy that goes points at the kept item.
  UPDATE "Item" i SET "templateItemId" = c.kept
    FROM "template_item_copies" c
    WHERE c."id" <> c.kept AND i."templateItemId" = c."id";

  DELETE FROM "TemplateItem" ti USING "template_item_copies" c WHERE ti."id" = c."id" AND c."id" <> c.kept;
  GET DIAGNOSTICS merged = ROW_COUNT;
  DROP TABLE "template_item_copies";

  -- Rooms are the room rows from now on.
  UPDATE "TemplateItem" SET "track" = '', "trackOrder" = NULL
    WHERE ("track" <> '' OR "trackOrder" IS NOT NULL) AND (congregation_id IS NULL OR "congregationId" = congregation_id);
  RETURN merged;
END
$function$;

-- 7. Required, and a template item goes with its schedule template (D11): a deleted schedule template takes its items
--    (the app deletes them first, deleteScheduleTemplate, so nothing else changes). An item keeps its schedule's cascade.
ALTER TABLE "TemplateItem" DROP CONSTRAINT IF EXISTS "TemplateItem_scheduleTemplateId_fkey";
ALTER TABLE "TemplateItem" ADD CONSTRAINT "TemplateItem_scheduleTemplateId_fkey"
  FOREIGN KEY ("scheduleTemplateId") REFERENCES "ScheduleTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TemplateItem" ALTER COLUMN "scheduleTemplateId" SET NOT NULL;
ALTER TABLE "Item" ALTER COLUMN "scheduleId" SET NOT NULL;

-- 8. The old tables: allowed roles and rooms first, then the parts, then their parents.
DROP TABLE "EventPartAllowedRole";
DROP TABLE "EventServicePartAllowedRole";
DROP TABLE "TemplatePartAllowedRole";
DROP TABLE "TemplateServicePartAllowedRole";
DROP TABLE "TemplatePartRoom";
DROP TABLE "TemplateResponsible";
DROP TABLE "EventPart";
DROP TABLE "EventServicePart";
DROP TABLE "TemplatePart";
DROP TABLE "TemplateServicePart";

-- 9. The columns: the legacy keys and TemplateItem.templateId (its foreign key and index go with it), Event.status, and
--    the type's own recurrence, which a repetition holds since 8a-3b.
ALTER TABLE "TemplateItem" DROP COLUMN "legacyPartId", DROP COLUMN "legacyServiceId", DROP COLUMN "templateId";
ALTER TABLE "Item" DROP COLUMN "legacyPartId", DROP COLUMN "legacyServiceId";
ALTER TABLE "Event" DROP COLUMN "status";
ALTER TABLE "EventTemplate" DROP COLUMN "weekDay", DROP COLUMN "isRecurring", DROP COLUMN "startTime",
  DROP COLUMN "endTime", DROP COLUMN "generatedUntil";

-- 10. The functions nothing calls any more: the mirrors (their triggers went with the tables), the part's room trigger's
--     function, and the copies merge of the old parts (the migrations that ran it are over).
DROP FUNCTION IF EXISTS "mirror_event_part_allowed_role"();
DROP FUNCTION IF EXISTS "mirror_event_part"();
DROP FUNCTION IF EXISTS "mirror_event_service_part_allowed_role"();
DROP FUNCTION IF EXISTS "mirror_event_service_part"();
DROP FUNCTION IF EXISTS "mirror_template_part_allowed_role"();
DROP FUNCTION IF EXISTS "mirror_template_part_room"();
DROP FUNCTION IF EXISTS "mirror_template_part"();
DROP FUNCTION IF EXISTS "mirror_template_service_part_allowed_role"();
DROP FUNCTION IF EXISTS "mirror_template_service_part"();
DROP FUNCTION IF EXISTS "template_part_room"();
DROP FUNCTION IF EXISTS "merge_template_part_copies"(integer);
