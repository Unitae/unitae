-- Rooms are never deleted from under a row being put in them, nor with one (ItemRoom.roomId cascades, so the row went
-- with the room, and who held it, without a word): a room is locked before it is folded or pruned. Single-part writers
-- and a room's removal take a part, then its room, then the rows (a part the removal finds only once it holds the room
-- is locked after it); a room's renumbering, a transaction changing several parts, or that late part's writer taking
-- the room can still deadlock with them, which fails loudly (40P01), never silently.
--
-- 1. A room folded into a meeting's main room (a part given its name, or the main hall's order) takes its parts with it,
-- all of them or none: a part already in both rooms has one row per room, which cannot both be the main room's, and
-- deleting the room took the row left behind. The room now stays when a part is in both, the part written going into
-- it; and it is locked before it is folded, so a row being put in it meanwhile moves with the others.
CREATE OR REPLACE FUNCTION "schedule_room_for"(schedule_id int, track text, track_order int, congregation_id int,
  rename_main boolean DEFAULT false)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE main_id int; main_name text; template_main text; room_id int;
BEGIN
  main_id := "schedule_main_room"(schedule_id, congregation_id);
  IF track = '' THEN RETURN main_id; END IF;
  SELECT "id" INTO room_id FROM "ScheduleRoom" WHERE "scheduleId" = schedule_id AND "name" = track;
  IF room_id = main_id THEN RETURN main_id; END IF;
  SELECT "name" INTO main_name FROM "ScheduleRoom" WHERE "id" = main_id;
  -- The template's main room names the meeting's: which copy is written first must not decide it.
  SELECT r."name" INTO template_main FROM "Schedule" s JOIN "ScheduleTemplateRoom" r
    ON r."scheduleTemplateId" = s."scheduleTemplateId" AND r."key" = 'main' WHERE s."id" = schedule_id;
  -- The main room: the editor's main hall (room order 1), renamed with it, or the first room named while it has none.
  IF track_order = 1 OR rename_main OR track = template_main OR (template_main IS NULL AND main_name IS NULL
      AND NOT EXISTS (SELECT 1 FROM "ScheduleRoom" WHERE "scheduleId" = schedule_id AND "id" <> main_id)) THEN
    IF room_id IS NOT NULL THEN
      -- Another room carries the name. Locked first: a row another writer is putting in it waits, then moves with the
      -- others, instead of going with the room (its rows cascade); a writer after the room went retries (item_room).
      PERFORM 1 FROM "ScheduleRoom" WHERE "id" = room_id FOR UPDATE;
      -- A part held in it and in the main room cannot have both rows in the main room: the room stays, all its parts
      -- with it, the main room keeps its name, and the part written goes into it, where its name says, so that every
      -- reader (its row, its track) places it alike.
      IF EXISTS (SELECT 1 FROM "ItemRoom" l JOIN "ItemRoom" o ON o."itemId" = l."itemId" AND o."roomId" = main_id
          WHERE l."roomId" = room_id) THEN
        RETURN room_id;
      END IF;
      -- Otherwise its parts join the main room, and it goes.
      UPDATE "ItemRoom" SET "roomId" = main_id WHERE "roomId" = room_id;
      DELETE FROM "ScheduleRoom" WHERE "id" = room_id;
    END IF;
    BEGIN
      UPDATE "ScheduleRoom" SET "name" = track, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = main_id AND "name" IS DISTINCT FROM track;
    EXCEPTION WHEN unique_violation THEN
      -- Another writer gave that name to another room at the same moment: the part is in the main room all the
      -- same, which keeps its name rather than failing the write.
      NULL;
    END;
    RETURN main_id;
  END IF;
  IF room_id IS NOT NULL THEN RETURN room_id; END IF;
  -- A new room, last in order; a second writer creating it at the same moment finds it instead of failing.
  INSERT INTO "ScheduleRoom" ("name", "order", "scheduleId", "congregationId", "updatedAt")
    VALUES (track, (SELECT COALESCE(MAX("order"), 0) + 1 FROM "ScheduleRoom" WHERE "scheduleId" = schedule_id), schedule_id, congregation_id, CURRENT_TIMESTAMP)
    ON CONFLICT ("scheduleId", "name") DO NOTHING;
  SELECT "id" INTO room_id FROM "ScheduleRoom" WHERE "scheduleId" = schedule_id AND "name" = track;
  RETURN room_id;
END
$$;

-- 2. An empty room leaves its meeting only once locked and seen empty in a statement of its own: a row being put in it
-- meanwhile (its foreign key holds the room) is waited for, and keeps it; one arriving after the room went fails on that
-- key, loudly (item_room retries), instead of its row going with the room.
CREATE OR REPLACE FUNCTION "prune_schedule_rooms"(schedule_id int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE candidate int;
BEGIN
  FOR candidate IN
    SELECT r."id" FROM "ScheduleRoom" r WHERE r."scheduleId" = schedule_id AND r."key" IS DISTINCT FROM 'main'
      AND NOT EXISTS (SELECT 1 FROM "ItemRoom" l WHERE l."roomId" = r."id")
    ORDER BY r."id" FOR UPDATE
  LOOP
    DELETE FROM "ScheduleRoom" r WHERE r."id" = candidate
      AND NOT EXISTS (SELECT 1 FROM "ItemRoom" l WHERE l."roomId" = r."id");
  END LOOP;
  UPDATE "ScheduleRoom" r SET "order" = n.place, "updatedAt" = CURRENT_TIMESTAMP
  FROM (
    SELECT "id", row_number() OVER (ORDER BY ("key" = 'main') IS TRUE DESC, "order", "id") - 1 AS place
    FROM "ScheduleRoom" WHERE "scheduleId" = schedule_id
  ) n
  WHERE r."id" = n."id" AND r."order" <> n.place;
END
$$;
