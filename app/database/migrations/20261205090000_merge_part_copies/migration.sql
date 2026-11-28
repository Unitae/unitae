-- Parallel rooms R4: a meeting's part held in several rooms is one item with a row per room. Meetings created before it
-- hold one copy per room (an item each, sharing its section and name, the main room's among them). Contract: who holds
-- what, in which room, on which meeting, is unchanged by this file; the copies become one part. A copy's own fields
-- (topic, note, duration, kind, labels, who may take it) go with it: the part keeps its main room's copy's.
--
-- A function rather than a one-off, so it can run again: copies written after this migration, and an archive's copies
-- (older than 2.24, or exported before this migration), which importMeetingRooms merges after every restore as the
-- template rooms' restore calls merge_template_part_copies.

-- 1. One congregation's copies, or every congregation's (a migration runs unscoped). Answers how many copies went.
CREATE OR REPLACE FUNCTION "merge_part_copies"(congregation_id int DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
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

  -- 4. The copies, now without a row, go: through their old row when they have one (its mirror takes the item), else
  -- the item itself (the check keeps one whose row did not move, which the pairs never leave).
  DELETE FROM "merge_part_pairs" m WHERE EXISTS (SELECT 1 FROM "ItemRoom" l WHERE l."itemId" = m."copy_id");
  SELECT count(*) INTO merged FROM "merge_part_pairs";
  DELETE FROM "EventPart" e USING "Item" i, "merge_part_pairs" m
  WHERE i."id" = m."copy_id" AND e."id" = i."legacyPartId";
  DELETE FROM "Item" i USING "merge_part_pairs" m WHERE i."id" = m."copy_id";

  -- 5. The board and the calendar feed read a part's updatedAt.
  UPDATE "Item" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "id" IN (SELECT "survivor_id" FROM "merge_part_pairs");
  RETURN merged;
END
$$;

-- 2. Every congregation's copies, now.
SELECT "merge_part_copies"();
