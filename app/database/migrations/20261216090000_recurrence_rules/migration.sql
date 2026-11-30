-- Repetitions (spec D16, D55, plan 7d-1): an event kind's events every week, each event linked to the occurrence it
-- stands for. Expand only: a new table and four nullable or defaulted columns on "Event", so the previous image runs on
-- it unaware. No backfill here: the new image's recurring-events job gives each recurring kind its repetition and links
-- its events on its first run (syncKindRule), the same code that serves a restored archive. Idempotent (IF NOT EXISTS,
-- constraints dropped before they are added). A repetition goes with its kind; a deleted repetition leaves its events.

CREATE TABLE IF NOT EXISTS "RecurrenceRule" (
    "id" SERIAL NOT NULL,
    "eventKindId" INTEGER NOT NULL,
    "weekDay" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "name" TEXT,
    "fieldValues" JSONB NOT NULL DEFAULT '{}',
    "assignees" JSONB NOT NULL DEFAULT '{}',
    "validFrom" TEXT NOT NULL,
    "validUntil" TEXT,
    "generatedUntil" TEXT,
    "congregationId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurrenceRule_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "RecurrenceRule_eventKindId_idx" ON "RecurrenceRule"("eventKindId");
CREATE UNIQUE INDEX IF NOT EXISTS "RecurrenceRule_id_congregationId_key" ON "RecurrenceRule"("id", "congregationId");

ALTER TABLE "RecurrenceRule" DROP CONSTRAINT IF EXISTS "RecurrenceRule_eventKindId_fkey";
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_eventKindId_fkey" FOREIGN KEY ("eventKindId") REFERENCES "EventTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecurrenceRule" DROP CONSTRAINT IF EXISTS "RecurrenceRule_congregationId_fkey";
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A weekday as on the kinds (0 = Sunday), and validity days (local `YYYY-MM-DD`, a format not checked here) whose end
-- is never before their start.
ALTER TABLE "RecurrenceRule" DROP CONSTRAINT IF EXISTS "RecurrenceRule_weekDay_check";
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_weekDay_check" CHECK ("weekDay" BETWEEN 0 AND 6);
ALTER TABLE "RecurrenceRule" DROP CONSTRAINT IF EXISTS "RecurrenceRule_validity_check";
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_validity_check" CHECK ("validUntil" IS NULL OR "validUntil" >= "validFrom");

ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "recurrenceRuleId" INTEGER;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "occurrenceDay" TEXT;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "changedOnce" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "schedulesGivenAt" TIMESTAMP(3);

-- One event per occurrence (plan T11). An event linked to a repetition always says which occurrence, so the key holds
-- for every linked event; the other way stays open, an event keeping its day when its repetition goes (SET NULL).
CREATE UNIQUE INDEX IF NOT EXISTS "Event_recurrenceRuleId_occurrenceDay_key" ON "Event"("recurrenceRuleId", "occurrenceDay");
ALTER TABLE "Event" DROP CONSTRAINT IF EXISTS "Event_occurrence_check";
ALTER TABLE "Event" ADD CONSTRAINT "Event_occurrence_check" CHECK ("recurrenceRuleId" IS NULL OR "occurrenceDay" IS NOT NULL);

ALTER TABLE "Event" DROP CONSTRAINT IF EXISTS "Event_recurrenceRuleId_fkey";
ALTER TABLE "Event" ADD CONSTRAINT "Event_recurrenceRuleId_fkey" FOREIGN KEY ("recurrenceRuleId") REFERENCES "RecurrenceRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RecurrenceRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RecurrenceRule" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "RecurrenceRule";
CREATE POLICY tenant_isolation ON "RecurrenceRule" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );
