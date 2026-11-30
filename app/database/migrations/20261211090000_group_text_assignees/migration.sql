-- A duty may be held by a publisher group, or by free text (another congregation, an outside body), instead of a person
-- (spec D13, D61). Which ones a duty allows is stored on the part type, the template item and the item. A meeting's
-- items copy their template item's when the meeting is created; nothing copies a part type's onto template items yet
-- (the editors setting them come later), so a part type's flags travel only through the archive. Expand-only and
-- idempotent: every flag starts off, every duty keeps its person, and a second run changes nothing.
ALTER TABLE "PartPreset" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PartPreset" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "assigneeGroupId" INTEGER;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "assigneeText" TEXT;

CREATE INDEX IF NOT EXISTS "Item_assigneeGroupId_idx" ON "Item"("assigneeGroupId");

ALTER TABLE "Item" DROP CONSTRAINT IF EXISTS "Item_assigneeGroupId_fkey";
ALTER TABLE "Item" ADD CONSTRAINT "Item_assigneeGroupId_fkey" FOREIGN KEY ("assigneeGroupId") REFERENCES "PublisherGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One holder at most: a person, a group, or a text.
ALTER TABLE "Item" DROP CONSTRAINT IF EXISTS "Item_assignee_check";
ALTER TABLE "Item" ADD CONSTRAINT "Item_assignee_check" CHECK (num_nonnulls("assigneeId", "assigneeGroupId", "assigneeText") <= 1);
