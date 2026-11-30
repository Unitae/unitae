-- A duty may be held by a publisher group, or by free text (another congregation, an outside body), instead of a person
-- (spec D13, D61). Which ones a duty allows is set part by part like its allowed roles: on the part type, copied onto
-- template items and items. Nothing changes for existing rows: every flag starts off and every duty keeps its person.
ALTER TABLE "PartPreset" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PartPreset" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "allowsGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "allowsText" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "assigneeGroupId" INTEGER;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "assigneeText" TEXT;

CREATE INDEX IF NOT EXISTS "Item_assigneeGroupId_idx" ON "Item"("assigneeGroupId");

ALTER TABLE "Item" ADD CONSTRAINT "Item_assigneeGroupId_fkey" FOREIGN KEY ("assigneeGroupId") REFERENCES "PublisherGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One holder at most: a person, a group, or a text.
ALTER TABLE "Item" ADD CONSTRAINT "Item_assignee_check" CHECK (num_nonnulls("assigneeId", "assigneeGroupId", "assigneeText") <= 1);
