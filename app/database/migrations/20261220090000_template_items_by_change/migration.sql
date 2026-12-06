-- Template items mirror the old template rows and take the app's writes side by side (plan 9c). An old row that a writer
-- still touches (the previous image during the rollout, and a writer that creates a new congregation's kinds through
-- nested `parts: { create }`), and the foreign keys Postgres still acts on by itself (a preset, a schedule template or a
-- room deleted: SET NULL), must neither overwrite what the app wrote nor bring back an item the app deleted. Contract:
-- who holds what, in which room, is unchanged for every row that exists, and no reader sees a difference.
--
-- 1. The old tables' owner checks go. Once the app deletes a schedule template's items directly, their old rows may
--    remain, and the foreign key sets their schedule template to null: the check would then refuse the deletion of a
--    schedule template no kind uses, though it owns no item any more. The rule moves to the items: each belongs to its
--    kind or to its schedule template, so such a template still cannot be deleted from under its items (the app takes
--    them first, deleteScheduleTemplate). Every item already does, mirroring an old row that did.
-- 2. Template rooms get an item twin, TemplateItemRoom: same keys, cascades and tenant isolation as TemplatePartRoom,
--    backfilled through TemplateItem.legacyPartId.
-- 3. The mirrors follow changes, by the rule of 20261127100000 for events. An insert still creates its item. An update
--    copies a column only when the old row changed it AND the item still holds the value the row had; a delete removes
--    the item by its legacy key. Allowed roles (decision): an old allowed-role row is removed by a cascade of its part
--    or its role, which removes the item's role too, or by a writer of the old rows that means it, so its delete keeps
--    removing the item's role. Its update moves a role only where the item still holds it in the row's old slot: a role
--    the app took off an item is never put back by an old row changing. Room rows: an old room row's insert reaches the
--    item; its delete and its room change reach it only where the item holds the old room.
--    Deletes, as a contract: an old row's deletion never removes an item the app moved on from. A part's or a duty's
--    row removes its item by the legacy key only while the item still belongs to the row's kind (the same templateId):
--    an item detached from its kind and kept by a schedule template survives its kind's deletion, the cascade of its
--    old row included; an item still of the kind goes with it, as it always did. An allowed-role or room row removes
--    the item's role or room only while its parent old row still exists, so a cascade from the parent's own deletion
--    is left to the parent's mirror; a direct delete of one row still reaches the item.
-- 4. `schedule_template_room_for` moves the item rows of a room it merges into the main room, as it moves the old rows.
-- 5. A part is held in its rooms when it is written on its item (`TemplateItem_room`), by the rule of `template_part_room`,
--    mirrored or not. The old row's chain (the TemplatePart mirror, depth above 1) leaves an insert and a room-less
--    change to its own room triggers, and does the moves itself at once; the app's writes and a foreign key's
--    (depth 1) are all done here. A duty never gets rooms, as its old row never did.
-- 6. `merge_template_item_copies`: the item-level merge of template copies, for restoring an archive older than 2.22
--    once the import of plan 9c writes items. It does not touch old rows: a copy's old row, if it has one, stays for the
--    writer of the old rows.

ALTER TABLE "TemplatePart" DROP CONSTRAINT IF EXISTS "TemplatePart_owner_check";
ALTER TABLE "TemplateServicePart" DROP CONSTRAINT IF EXISTS "TemplateServicePart_owner_check";
ALTER TABLE "TemplateItem" ADD CONSTRAINT "TemplateItem_owner_check"
  CHECK ("templateId" IS NOT NULL OR "scheduleTemplateId" IS NOT NULL);

CREATE TABLE "TemplateItemRoom" (
    "templateItemId" INTEGER NOT NULL,
    "roomId" INTEGER NOT NULL,
    "congregationId" INTEGER NOT NULL,

    CONSTRAINT "TemplateItemRoom_pkey" PRIMARY KEY ("templateItemId","roomId")
);

-- CreateIndex
CREATE INDEX "TemplateItemRoom_roomId_idx" ON "TemplateItemRoom"("roomId");

-- AddForeignKey
ALTER TABLE "TemplateItemRoom" ADD CONSTRAINT "TemplateItemRoom_templateItemId_fkey" FOREIGN KEY ("templateItemId") REFERENCES "TemplateItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemplateItemRoom" ADD CONSTRAINT "TemplateItemRoom_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "ScheduleTemplateRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemplateItemRoom" ADD CONSTRAINT "TemplateItemRoom_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation, as on every tenant table.
ALTER TABLE "TemplateItemRoom" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TemplateItemRoom" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TemplateItemRoom";
CREATE POLICY tenant_isolation ON "TemplateItemRoom" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );

-- The trigger comes before the backfill below, so a room deleted while the backfill runs is mirrored, not missed.
-- The rooms of a template part's item: an old room row's insert reaches it; its delete and its room change reach it
-- where the item holds the old room (the rule of the columns above).
CREATE OR REPLACE FUNCTION "mirror_template_part_room"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A cascade from its part's own deletion is left to the part's mirror (header, 3).
  IF TG_OP = 'UPDATE' OR (TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM "TemplatePart" WHERE "id" = OLD."templatePartId")) THEN
    DELETE FROM "TemplateItemRoom" r
      USING "TemplateItem" ti
      WHERE ti."legacyPartId" = OLD."templatePartId" AND r."templateItemId" = ti."id" AND r."roomId" = OLD."roomId";
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT FOUND THEN
    RETURN NEW;
  END IF;
  -- Only a room of the item's own schedule template reaches it: an item the app moved to another template (diverged
  -- from its old row) never takes that template's room. The old row's own schedule template is not the test: the app
  -- places an item without writing its old row's, so the two may differ while the item is in step.
  INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
    SELECT ti."id", NEW."roomId", NEW."congregationId"
    FROM "TemplateItem" ti
    JOIN "ScheduleTemplateRoom" sr ON sr."id" = NEW."roomId"
    WHERE ti."legacyPartId" = NEW."templatePartId" AND ti."scheduleTemplateId" = sr."scheduleTemplateId"
    ON CONFLICT ("templateItemId", "roomId") DO NOTHING;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "TemplatePartRoom_mirror" ON "TemplatePartRoom";
CREATE TRIGGER "TemplatePartRoom_mirror" AFTER INSERT OR DELETE OR UPDATE OF "roomId" ON "TemplatePartRoom"
  FOR EACH ROW EXECUTE FUNCTION "mirror_template_part_room"();

-- Backfill: every mirrored part's rooms (the rows that are already there are left as they are).
INSERT INTO "TemplateItemRoom" ("templateItemId", "roomId", "congregationId")
  SELECT ti."id", l."roomId", l."congregationId"
  FROM "TemplatePartRoom" l
  JOIN "TemplateItem" ti ON ti."legacyPartId" = l."templatePartId"
  ON CONFLICT DO NOTHING;

-- 3. The mirrors follow changes. A template part's copy: insert creates, update copies what the row changed while the
--    item still holds it, delete removes.
CREATE OR REPLACE FUNCTION "mirror_template_part"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Only while the item still belongs to the row's kind (header, 3): an item the app moved on from survives.
    DELETE FROM "TemplateItem" WHERE "legacyPartId" = OLD."id" AND "templateId" IS NOT DISTINCT FROM OLD."templateId";
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "TemplateItem" ("name", "section", "track", "trackOrder", "order", "durationMin", "allowExternalSpeaker", "speakerLabel", "readerLabel", "templateId", "scheduleTemplateId", "presetId", "legacyPartId", "congregationId")
      VALUES (NEW."name", NEW."section", NEW."track", NEW."trackOrder", NEW."order", NEW."durationMin", NEW."allowExternalSpeaker", NEW."speakerLabel", NEW."readerLabel", NEW."templateId", NEW."scheduleTemplateId", NEW."presetId", NEW."id", NEW."congregationId")
      ON CONFLICT ("legacyPartId") DO NOTHING;
    RETURN NEW;
  END IF;
  UPDATE "TemplateItem" AS ti SET
      "name" = CASE WHEN NEW."name" IS DISTINCT FROM OLD."name" AND ti."name" IS NOT DISTINCT FROM OLD."name" THEN NEW."name" ELSE ti."name" END,
      "section" = CASE WHEN NEW."section" IS DISTINCT FROM OLD."section" AND ti."section" IS NOT DISTINCT FROM OLD."section" THEN NEW."section" ELSE ti."section" END,
      "track" = CASE WHEN NEW."track" IS DISTINCT FROM OLD."track" AND ti."track" IS NOT DISTINCT FROM OLD."track" THEN NEW."track" ELSE ti."track" END,
      "trackOrder" = CASE WHEN NEW."trackOrder" IS DISTINCT FROM OLD."trackOrder" AND ti."trackOrder" IS NOT DISTINCT FROM OLD."trackOrder" THEN NEW."trackOrder" ELSE ti."trackOrder" END,
      "order" = CASE WHEN NEW."order" IS DISTINCT FROM OLD."order" AND ti."order" IS NOT DISTINCT FROM OLD."order" THEN NEW."order" ELSE ti."order" END,
      "durationMin" = CASE WHEN NEW."durationMin" IS DISTINCT FROM OLD."durationMin" AND ti."durationMin" IS NOT DISTINCT FROM OLD."durationMin" THEN NEW."durationMin" ELSE ti."durationMin" END,
      "allowExternalSpeaker" = CASE WHEN NEW."allowExternalSpeaker" IS DISTINCT FROM OLD."allowExternalSpeaker" AND ti."allowExternalSpeaker" IS NOT DISTINCT FROM OLD."allowExternalSpeaker" THEN NEW."allowExternalSpeaker" ELSE ti."allowExternalSpeaker" END,
      "speakerLabel" = CASE WHEN NEW."speakerLabel" IS DISTINCT FROM OLD."speakerLabel" AND ti."speakerLabel" IS NOT DISTINCT FROM OLD."speakerLabel" THEN NEW."speakerLabel" ELSE ti."speakerLabel" END,
      "readerLabel" = CASE WHEN NEW."readerLabel" IS DISTINCT FROM OLD."readerLabel" AND ti."readerLabel" IS NOT DISTINCT FROM OLD."readerLabel" THEN NEW."readerLabel" ELSE ti."readerLabel" END,
      "templateId" = CASE WHEN NEW."templateId" IS DISTINCT FROM OLD."templateId" AND ti."templateId" IS NOT DISTINCT FROM OLD."templateId" THEN NEW."templateId" ELSE ti."templateId" END,
      "scheduleTemplateId" = CASE WHEN NEW."scheduleTemplateId" IS DISTINCT FROM OLD."scheduleTemplateId" AND ti."scheduleTemplateId" IS NOT DISTINCT FROM OLD."scheduleTemplateId" THEN NEW."scheduleTemplateId" ELSE ti."scheduleTemplateId" END,
      "presetId" = CASE WHEN NEW."presetId" IS DISTINCT FROM OLD."presetId" AND ti."presetId" IS NOT DISTINCT FROM OLD."presetId" THEN NEW."presetId" ELSE ti."presetId" END,
      "congregationId" = CASE WHEN NEW."congregationId" IS DISTINCT FROM OLD."congregationId" AND ti."congregationId" IS NOT DISTINCT FROM OLD."congregationId" THEN NEW."congregationId" ELSE ti."congregationId" END
    WHERE ti."legacyPartId" = NEW."id";
  RETURN NEW;
END
$$;

-- A duty's copy, the same rule on its legacy key.
CREATE OR REPLACE FUNCTION "mirror_template_service_part"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Only while the item still belongs to the row's kind (header, 3): an item the app moved on from survives.
    DELETE FROM "TemplateItem" WHERE "legacyServiceId" = OLD."id" AND "templateId" IS NOT DISTINCT FROM OLD."templateId";
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "TemplateItem" ("name", "key", "order", "templateId", "scheduleTemplateId", "presetId", "legacyServiceId", "congregationId")
      VALUES (NEW."name", NEW."key", NEW."order", NEW."templateId", NEW."scheduleTemplateId", NEW."presetId", NEW."id", NEW."congregationId")
      ON CONFLICT ("legacyServiceId") DO NOTHING;
    RETURN NEW;
  END IF;
  UPDATE "TemplateItem" AS ti SET
      "name" = CASE WHEN NEW."name" IS DISTINCT FROM OLD."name" AND ti."name" IS NOT DISTINCT FROM OLD."name" THEN NEW."name" ELSE ti."name" END,
      "key" = CASE WHEN NEW."key" IS DISTINCT FROM OLD."key" AND ti."key" IS NOT DISTINCT FROM OLD."key" THEN NEW."key" ELSE ti."key" END,
      "order" = CASE WHEN NEW."order" IS DISTINCT FROM OLD."order" AND ti."order" IS NOT DISTINCT FROM OLD."order" THEN NEW."order" ELSE ti."order" END,
      "templateId" = CASE WHEN NEW."templateId" IS DISTINCT FROM OLD."templateId" AND ti."templateId" IS NOT DISTINCT FROM OLD."templateId" THEN NEW."templateId" ELSE ti."templateId" END,
      "scheduleTemplateId" = CASE WHEN NEW."scheduleTemplateId" IS DISTINCT FROM OLD."scheduleTemplateId" AND ti."scheduleTemplateId" IS NOT DISTINCT FROM OLD."scheduleTemplateId" THEN NEW."scheduleTemplateId" ELSE ti."scheduleTemplateId" END,
      "presetId" = CASE WHEN NEW."presetId" IS DISTINCT FROM OLD."presetId" AND ti."presetId" IS NOT DISTINCT FROM OLD."presetId" THEN NEW."presetId" ELSE ti."presetId" END,
      "congregationId" = CASE WHEN NEW."congregationId" IS DISTINCT FROM OLD."congregationId" AND ti."congregationId" IS NOT DISTINCT FROM OLD."congregationId" THEN NEW."congregationId" ELSE ti."congregationId" END
    WHERE ti."legacyServiceId" = NEW."id";
  RETURN NEW;
END
$$;

-- Allowed roles of a part: an insert adds the role to its item's slot; an update moves it only where the item still
-- holds it in the row's old slot; a delete removes it (see the header).
CREATE OR REPLACE FUNCTION "mirror_template_part_allowed_role"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- A cascade from its part's own deletion is left to the part's mirror (header, 3).
    IF EXISTS (SELECT 1 FROM "TemplatePart" WHERE "id" = OLD."partId") THEN
      DELETE FROM "TemplateItemAllowedRole" r
        USING "TemplateItem" ti
        WHERE ti."legacyPartId" = OLD."partId" AND r."itemId" = ti."id" AND r."roleId" = OLD."roleId"
          AND r."slot" = "item_slot"(OLD."asKind");
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM "TemplateItemAllowedRole" r
      USING "TemplateItem" ti
      WHERE ti."legacyPartId" = OLD."partId" AND r."itemId" = ti."id" AND r."roleId" = OLD."roleId"
        AND r."slot" = "item_slot"(OLD."asKind");
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
  END IF;
  INSERT INTO "TemplateItemAllowedRole" ("itemId", "roleId", "slot", "congregationId")
    SELECT ti."id", NEW."roleId", "item_slot"(NEW."asKind"), NEW."congregationId"
    FROM "TemplateItem" ti WHERE ti."legacyPartId" = NEW."partId"
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;

-- The same for a duty, whose only slot is `main`.
CREATE OR REPLACE FUNCTION "mirror_template_service_part_allowed_role"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "TemplateServicePart" WHERE "id" = OLD."servicePartId") THEN
      DELETE FROM "TemplateItemAllowedRole" r
        USING "TemplateItem" ti
        WHERE ti."legacyServiceId" = OLD."servicePartId" AND r."itemId" = ti."id" AND r."roleId" = OLD."roleId"
          AND r."slot" = 'main';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM "TemplateItemAllowedRole" r
      USING "TemplateItem" ti
      WHERE ti."legacyServiceId" = OLD."servicePartId" AND r."itemId" = ti."id" AND r."roleId" = OLD."roleId"
        AND r."slot" = 'main';
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
  END IF;
  INSERT INTO "TemplateItemAllowedRole" ("itemId", "roleId", "slot", "congregationId")
    SELECT ti."id", NEW."roleId", 'main', NEW."congregationId"
    FROM "TemplateItem" ti WHERE ti."legacyServiceId" = NEW."servicePartId"
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;


-- 4. A room merged into the main room takes its parts' item rows along, as its part rows (the merge's own UPDATE of
--    TemplatePartRoom reaches the item through the mirror above, and this one covers the items the old rows do not
--    name). The rest of the function is unchanged (20261130090000_template_rooms).
CREATE OR REPLACE FUNCTION "schedule_template_room_for"(template_id int, track text, track_order int, congregation_id int,
  rename_main boolean DEFAULT false)
RETURNS int LANGUAGE plpgsql AS $$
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
      -- Another room carries the name: its parts join the main room, and it goes.
      UPDATE "TemplatePartRoom" l SET "roomId" = main_id WHERE l."roomId" = room_id
        AND NOT EXISTS (SELECT 1 FROM "TemplatePartRoom" o WHERE o."roomId" = main_id AND o."templatePartId" = l."templatePartId");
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

-- 5. A part written on its item, mirrored or not: its rooms, by the rule of template_part_room (see the header). A duty
--    (legacyServiceId) never gets rooms, as its old row never did.
CREATE OR REPLACE FUNCTION "template_item_room"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE room_id int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."legacyServiceId" IS NULL AND OLD."scheduleTemplateId" IS NOT NULL THEN
      -- Its rows go first: the cascade that would remove them comes after this trigger.
      DELETE FROM "TemplateItemRoom" WHERE "templateItemId" = OLD."id";
      PERFORM "prune_schedule_template_rooms"(OLD."scheduleTemplateId");
    END IF;
    RETURN OLD;
  END IF;
  -- A duty never holds rooms, as its old row never did.
  IF NEW."legacyServiceId" IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- The TemplatePart mirror updating its item runs at depth above 1: the chain's own room triggers (template_part_room,
  -- then the TemplatePartRoom mirror) write the same rooms, so this trigger leaves an insert and any other change of
  -- that item to them. A move or a removal from the programme is still done here, at once, as the chain does it: the
  -- rows are reset to the new template's main room (or none), which the chain's mirror then finds in place. Writes of
  -- the app and of a foreign key (SET NULL, a schedule template or a preset deleted) run at depth 1: all of them here.
  IF NEW."legacyPartId" IS NOT NULL AND pg_trigger_depth() > 1
    AND (TG_OP <> 'UPDATE' OR OLD."scheduleTemplateId" IS NOT DISTINCT FROM NEW."scheduleTemplateId") THEN
    RETURN NEW;
  END IF;
  IF NEW."scheduleTemplateId" IS NULL
    OR NOT EXISTS (SELECT 1 FROM "ScheduleTemplate" WHERE "id" = NEW."scheduleTemplateId" AND "kind" = 'programme') THEN
    DELETE FROM "TemplateItemRoom" WHERE "templateItemId" = NEW."id";
  ELSIF TG_OP = 'UPDATE' AND OLD."scheduleTemplateId" IS NOT NULL
    AND OLD."scheduleTemplateId" IS DISTINCT FROM NEW."scheduleTemplateId" THEN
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

DROP TRIGGER IF EXISTS "TemplateItem_room" ON "TemplateItem";
CREATE TRIGGER "TemplateItem_room" AFTER INSERT OR DELETE OR UPDATE OF "track", "trackOrder", "scheduleTemplateId" ON "TemplateItem"
  FOR EACH ROW EXECUTE FUNCTION "template_item_room"();

-- 6. The item-level merge of template copies (merge_template_part_copies, 20261205090000 / 20261130090000): a copy is
--    a part with a track, in a programme schedule template, whose room is not the main one's; the copies of one part
--    (same template, section and name, paired by their place among the items of that name in their room) become one
--    item held in their rooms and in the main room. What pointed at a copy points at the kept item; the copies go; the
--    kept item's tracks are cleared (its rooms are its rows). Returns how many copies went.
CREATE OR REPLACE FUNCTION "merge_template_item_copies"(congregation_id int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE merged int;
BEGIN
  CREATE TEMP TABLE "template_item_copies" ON COMMIT DROP AS
    WITH own AS (
      SELECT DISTINCT ON (ti."id") ti."id", ti."templateId", ti."scheduleTemplateId", ti."section", ti."name",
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
          PARTITION BY o."templateId", o."scheduleTemplateId", o."section", o."name", o."roomId"
          ORDER BY o."order", o."id"
        ) AS rank
      FROM own o
    )
    SELECT p."id", p."scheduleTemplateId" AS template_id, p."roomId" AS room_id, p."congregationId",
      first_value(p."id") OVER (
        PARTITION BY p."templateId", p."scheduleTemplateId", p."section", p."name", p.rank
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
$$;
