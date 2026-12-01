-- Untouched events (spec §5.1a, plan T13, step 7d-1c-1): when a person first changed what an event holds — an item, who
-- may take it or holds it in a room, a schedule or its rooms, an answer to its kind's questions. An event the
-- recurring-events job created and nobody changed so is untouched: it moves and goes with its kind by itself, as an empty
-- meeting did. Expand only: a nullable column the previous image ignores, and a trigger that records that image's writes
-- too. Idempotent while no system write has run (step 2 reads what events hold, not who wrote it): IF NOT EXISTS, CREATE
-- OR REPLACE, each trigger dropped before it is created, the backfill only where the mark is unset.

-- 1. The mark.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "contentChangedAt" TIMESTAMP(3);

-- 2. An event already holding something was prepared: marked now. Not only an item or an answer: the job has never given
-- an event a schedule, so a schedule (left by a part added then removed) or a legacy part or duty row came from a person
-- or a restore, as the same writes after this migration mark it. One holding nothing stays unset, and still moves.
UPDATE "Event" e SET "contentChangedAt" = CURRENT_TIMESTAMP
WHERE e."contentChangedAt" IS NULL
  AND (
    EXISTS (SELECT 1 FROM "Item" i WHERE i."eventId" = e."id")
    OR EXISTS (SELECT 1 FROM "EventFieldValue" v WHERE v."eventId" = e."id")
    OR EXISTS (SELECT 1 FROM "Schedule" s WHERE s."eventId" = e."id")
    OR EXISTS (SELECT 1 FROM "EventPart" p WHERE p."eventId" = e."id")
    OR EXISTS (SELECT 1 FROM "EventServicePart" d WHERE d."eventId" = e."id")
  );

-- 3. Kept by the six tables holding an event's content, on writes to the columns a person changes (a column written
-- with its own value counts, erring on « touched »): never a conflict flag, a timestamp, or the preset, template item or
-- schedule template a row came from. What is not a person's change here leaves it unset:
--   - a foreign key's cascade or SET NULL from deleting a row elsewhere, told apart by the row it followed being gone
--     (pg_trigger_depth() cannot: it fires at the depth of the statement that caused it) — a role, a kind's question, a
--     person (an answer, an assignee or an assistant), a speaker, a group. The event going takes every row's lookup of it
--     with it; a schedule, an item or a room a person deletes marks the event by its own row;
--   - the system's own writes of an event's content (the recurring-events job giving its kind's schedules), which say
--     so with `SET LOCAL app.system_content = 'on'`. A later data migration rewriting these tables must say so too, or
--     every event it touches stops being untouched.
-- A row's fields are read only for the table and operation they belong to: PL/pgSQL evaluates every field an
-- expression names, AND or not.
CREATE OR REPLACE FUNCTION "event_content_changed"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed RECORD;
  event_id INTEGER;
BEGIN
  IF current_setting('app.system_content', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    changed := OLD;
  ELSE
    changed := NEW;
  END IF;
  IF TG_TABLE_NAME = 'ItemAllowedRole' AND TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "Role" WHERE "id" = OLD."roleId") THEN
      RETURN NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'EventFieldValue' AND TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "EventKindField" WHERE "id" = OLD."fieldId") THEN
      RETURN NULL;
    END IF;
    IF OLD."memberId" IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "Member" WHERE "id" = OLD."memberId") THEN
        RETURN NULL;
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME IN ('Item', 'ItemRoom') AND TG_OP = 'UPDATE' THEN
    IF OLD."assigneeId" IS NOT NULL AND NEW."assigneeId" IS NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "Member" WHERE "id" = OLD."assigneeId") THEN
        RETURN NULL;
      END IF;
    END IF;
    IF OLD."assistantId" IS NOT NULL AND NEW."assistantId" IS NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "Member" WHERE "id" = OLD."assistantId") THEN
        RETURN NULL;
      END IF;
    END IF;
    IF OLD."externalSpeakerId" IS NOT NULL AND NEW."externalSpeakerId" IS NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "ExternalSpeaker" WHERE "id" = OLD."externalSpeakerId") THEN
        RETURN NULL;
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'Item' THEN
      IF OLD."assigneeGroupId" IS NOT NULL AND NEW."assigneeGroupId" IS NULL THEN
        IF NOT EXISTS (SELECT 1 FROM "PublisherGroup" WHERE "id" = OLD."assigneeGroupId") THEN
          RETURN NULL;
        END IF;
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME IN ('Item', 'Schedule', 'EventFieldValue') THEN
    event_id := changed."eventId";
  ELSIF TG_TABLE_NAME IN ('ItemRoom', 'ItemAllowedRole') THEN
    SELECT "eventId" INTO event_id FROM "Item" WHERE "id" = changed."itemId";
  ELSIF TG_TABLE_NAME = 'ScheduleRoom' THEN
    SELECT "eventId" INTO event_id FROM "Schedule" WHERE "id" = changed."scheduleId";
  ELSE
    -- A table joining the trigger needs its own way to its event (and its own « gone » checks): never a guess.
    RAISE EXCEPTION 'event_content_changed: no way from % to its event', TG_TABLE_NAME;
  END IF;
  UPDATE "Event" SET "contentChangedAt" = CURRENT_TIMESTAMP WHERE "id" = event_id AND "contentChangedAt" IS NULL;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "Item_content_changed" ON "Item";
CREATE TRIGGER "Item_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "name", "order", "topic", "note", "section", "track", "trackOrder", "durationMin",
    "speakerLabel", "readerLabel", "assigneeId", "assistantId", "allowExternalSpeaker", "externalSpeakerId",
    "allowsGroup", "allowsText", "assigneeGroupId", "assigneeText", "scheduleId"
  ON "Item" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

DROP TRIGGER IF EXISTS "ItemRoom_content_changed" ON "ItemRoom";
CREATE TRIGGER "ItemRoom_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "itemId", "roomId", "assigneeId", "assistantId", "externalSpeakerId"
  ON "ItemRoom" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

DROP TRIGGER IF EXISTS "ItemAllowedRole_content_changed" ON "ItemAllowedRole";
CREATE TRIGGER "ItemAllowedRole_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "itemId", "roleId", "slot"
  ON "ItemAllowedRole" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

DROP TRIGGER IF EXISTS "Schedule_content_changed" ON "Schedule";
CREATE TRIGGER "Schedule_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "name", "key", "kind", "order", "status"
  ON "Schedule" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

DROP TRIGGER IF EXISTS "ScheduleRoom_content_changed" ON "ScheduleRoom";
CREATE TRIGGER "ScheduleRoom_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "scheduleId", "name", "key", "order"
  ON "ScheduleRoom" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

DROP TRIGGER IF EXISTS "EventFieldValue_content_changed" ON "EventFieldValue";
CREATE TRIGGER "EventFieldValue_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "fieldId", "value", "memberId"
  ON "EventFieldValue" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();
