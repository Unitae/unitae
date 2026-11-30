-- An event kind gets its own responsible role (spec D54): who decides the kind and creates and changes its events.
-- No backfill: existing kinds start without one, so « Gérer les programmes » alone acts on their events until one is
-- set.
ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "responsibleRoleId" INTEGER;

CREATE INDEX IF NOT EXISTS "EventTemplate_responsibleRoleId_idx" ON "EventTemplate"("responsibleRoleId");

ALTER TABLE "EventTemplate" ADD CONSTRAINT "EventTemplate_responsibleRoleId_fkey" FOREIGN KEY ("responsibleRoleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;
