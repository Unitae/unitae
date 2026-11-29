-- Parallel rooms R5: a meeting part's people live on its room rows alone. Contract: who holds what, in which room, on
-- which meeting, is unchanged by this file. The Item_room trigger stops copying an item's people onto its rows (a part
-- held in several rooms onto its main row, a part in one room onto its row), and a part's item stops holding them.

-- 1. A meeting part's room rows follow its programme and its track as before; its people are written on them. A part
-- made with people on its item (an archive restored through its old rows) has them on its first row, made with it;
-- the restore then clears the item's (importMeetingRooms), as step 2 does here.
CREATE OR REPLACE FUNCTION "item_room"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE room_id int; renamed boolean := false; rows_held int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."scheduleId" IS NOT NULL THEN
      -- Its rows go first: the cascade that would remove them comes after this trigger.
      DELETE FROM "ItemRoom" WHERE "itemId" = OLD."id";
      PERFORM "prune_schedule_rooms"(OLD."scheduleId");
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."scheduleId" IS NULL
    OR NOT EXISTS (SELECT 1 FROM "Schedule" WHERE "id" = NEW."scheduleId" AND "kind" = 'programme') THEN
    -- Leaving the programme would take every room's people: refused for a part held in several, as a move is.
    IF TG_OP = 'UPDATE' AND (SELECT count(*) FROM "ItemRoom" WHERE "itemId" = NEW."id") >= 2 THEN
      RAISE EXCEPTION 'Item % is held in several rooms: it cannot leave its programme', NEW."id";
    END IF;
    DELETE FROM "ItemRoom" WHERE "itemId" = NEW."id";
    IF TG_OP = 'UPDATE' AND OLD."scheduleId" IS DISTINCT FROM NEW."scheduleId" AND OLD."scheduleId" IS NOT NULL THEN
      PERFORM "prune_schedule_rooms"(OLD."scheduleId");
    END IF;
    RETURN NEW;
  END IF;

  SELECT count(*) INTO rows_held FROM "ItemRoom" WHERE "itemId" = NEW."id";
  IF rows_held >= 2 THEN
    IF TG_OP = 'UPDATE' AND OLD."scheduleId" IS DISTINCT FROM NEW."scheduleId" THEN
      -- No writer moves a part held in several rooms to another meeting's programme: one that did would map its
      -- rooms by name onto rooms the target may name otherwise, and could lose a room's person. Refused, loudly.
      RAISE EXCEPTION 'Item % is held in several rooms: it cannot move to another programme', NEW."id";
    END IF;
    RETURN NEW;
  END IF;

  -- A part in one room, or none yet.
  IF TG_OP = 'UPDATE' AND OLD."track" <> '' AND NEW."track" IS DISTINCT FROM OLD."track" THEN
    -- The main room's parts all renamed at once: the main room takes the name, rather than a new room.
    renamed := EXISTS (
      SELECT 1 FROM "ItemRoom" l JOIN "ScheduleRoom" r ON r."id" = l."roomId" AND r."key" = 'main'
      WHERE l."itemId" = NEW."id"
    ) AND NOT EXISTS (
      SELECT 1 FROM "Item" p
      JOIN "ItemRoom" l ON l."itemId" = p."id"
      JOIN "ScheduleRoom" r ON r."id" = l."roomId" AND r."key" = 'main'
      WHERE r."scheduleId" = NEW."scheduleId" AND p."id" <> NEW."id" AND p."track" = OLD."track"
    );
  END IF;
  -- A room another writer empties and removes at the same moment is made again, once.
  FOR attempt IN 1..2 LOOP
    BEGIN
      room_id := "schedule_room_for"(NEW."scheduleId", NEW."track", NEW."trackOrder", NEW."congregationId", renamed);
      IF TG_OP = 'INSERT' OR rows_held = 0 THEN
        UPDATE "ItemRoom" SET
          "roomId" = room_id,
          "assigneeId" = NEW."assigneeId",
          "assistantId" = NEW."assistantId",
          "externalSpeakerId" = NEW."externalSpeakerId",
          "hasConflict" = NEW."hasConflict",
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "itemId" = NEW."id";
      ELSE
        -- Its room only: a part's people live on its rows, written there (parallel rooms R5).
        UPDATE "ItemRoom" SET "roomId" = room_id, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "itemId" = NEW."id" AND "roomId" IS DISTINCT FROM room_id;
        -- Nothing to move is no row to make: the row is there.
        IF NOT FOUND THEN EXIT; END IF;
      END IF;
      IF NOT FOUND THEN
        INSERT INTO "ItemRoom" ("itemId", "roomId", "assigneeId", "assistantId", "externalSpeakerId", "hasConflict", "congregationId", "updatedAt")
          VALUES (NEW."id", room_id, NEW."assigneeId", NEW."assistantId", NEW."externalSpeakerId", NEW."hasConflict", NEW."congregationId", CURRENT_TIMESTAMP)
          ON CONFLICT ("itemId", "roomId") DO NOTHING;
      END IF;
      EXIT;
    EXCEPTION WHEN foreign_key_violation THEN
      IF attempt = 2 THEN RAISE; END IF;
    END;
  END LOOP;
  PERFORM "prune_schedule_rooms"(NEW."scheduleId");
  IF TG_OP = 'UPDATE' AND OLD."scheduleId" IS DISTINCT FROM NEW."scheduleId" AND OLD."scheduleId" IS NOT NULL THEN
    PERFORM "prune_schedule_rooms"(OLD."scheduleId");
  END IF;
  RETURN NEW;
END
$$;

-- The trigger now runs on a write of what places a part (its programme, its track) and on its insert and delete: a
-- write of its people alone has nothing to do on its rows, and must not run the room logic (schedule_room_for makes or
-- renames rooms by track: a part in a room renamed for one meeting would go back to a room of its old name).
DROP TRIGGER IF EXISTS "Item_room" ON "Item";
CREATE TRIGGER "Item_room" AFTER INSERT OR DELETE OR UPDATE OF "track", "trackOrder", "scheduleId" ON "Item"
  FOR EACH ROW EXECUTE FUNCTION "item_room"();

-- 2. A part's people and conflict leave its item, now that nothing copies them (step 1 first: the trigger would have
-- written these nulls onto the rows). A duty keeps its own: it has no rows; nor does a part without a row lose its
-- people (none is known). "updatedAt" stays: nothing a reader sees changes, and a touch would mark every programme
-- « mis à jour ».
UPDATE "Item" i SET "assigneeId" = NULL, "assistantId" = NULL, "externalSpeakerId" = NULL, "hasConflict" = false
FROM "Schedule" s
WHERE s."id" = i."scheduleId" AND s."kind" = 'programme'
  AND EXISTS (SELECT 1 FROM "ItemRoom" r WHERE r."itemId" = i."id")
  AND (i."assigneeId" IS NOT NULL OR i."assistantId" IS NOT NULL OR i."externalSpeakerId" IS NOT NULL OR i."hasConflict");

-- 3. The copies written since the copies merge (20261205090000_merge_part_copies) made one part too.
SELECT "merge_part_copies"();
