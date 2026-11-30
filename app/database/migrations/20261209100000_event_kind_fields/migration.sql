-- An event kind's questions and each event's answers (spec D15, D59, D60): « Lieu », « Format »… asked on the
-- event form. Expand only: two new tables, nothing existing changes, so the previous image runs on it unaware.
-- Idempotent (IF NOT EXISTS, constraints dropped before they are added). A question goes with its kind, an answer with
-- its question, its event or the member it names (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS "EventKindField" (
    "id" SERIAL NOT NULL,
    "eventKindId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "order" INTEGER NOT NULL DEFAULT 0,
    "showOnDocuments" BOOLEAN NOT NULL DEFAULT true,
    "congregationId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventKindField_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EventFieldValue" (
    "id" SERIAL NOT NULL,
    "eventId" INTEGER NOT NULL,
    "fieldId" INTEGER NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "memberId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventFieldValue_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EventKindField_eventKindId_idx" ON "EventKindField"("eventKindId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventKindField_id_congregationId_key" ON "EventKindField"("id", "congregationId");
CREATE INDEX IF NOT EXISTS "EventFieldValue_fieldId_idx" ON "EventFieldValue"("fieldId");
CREATE INDEX IF NOT EXISTS "EventFieldValue_memberId_idx" ON "EventFieldValue"("memberId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventFieldValue_eventId_fieldId_key" ON "EventFieldValue"("eventId", "fieldId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventFieldValue_id_congregationId_key" ON "EventFieldValue"("id", "congregationId");

ALTER TABLE "EventKindField" DROP CONSTRAINT IF EXISTS "EventKindField_eventKindId_fkey";
ALTER TABLE "EventKindField" ADD CONSTRAINT "EventKindField_eventKindId_fkey" FOREIGN KEY ("eventKindId") REFERENCES "EventTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventKindField" DROP CONSTRAINT IF EXISTS "EventKindField_congregationId_fkey";
ALTER TABLE "EventKindField" ADD CONSTRAINT "EventKindField_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventFieldValue" DROP CONSTRAINT IF EXISTS "EventFieldValue_eventId_fkey";
ALTER TABLE "EventFieldValue" ADD CONSTRAINT "EventFieldValue_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventFieldValue" DROP CONSTRAINT IF EXISTS "EventFieldValue_fieldId_fkey";
ALTER TABLE "EventFieldValue" ADD CONSTRAINT "EventFieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "EventKindField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventFieldValue" DROP CONSTRAINT IF EXISTS "EventFieldValue_memberId_fkey";
ALTER TABLE "EventFieldValue" ADD CONSTRAINT "EventFieldValue_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventFieldValue" DROP CONSTRAINT IF EXISTS "EventFieldValue_congregationId_fkey";
ALTER TABLE "EventFieldValue" ADD CONSTRAINT "EventFieldValue_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The six kinds of question (D60).
ALTER TABLE "EventKindField" DROP CONSTRAINT IF EXISTS "EventKindField_type_check";
ALTER TABLE "EventKindField" ADD CONSTRAINT "EventKindField_type_check" CHECK ("type" IN ('text', 'longText', 'choice', 'link', 'date', 'person'));

ALTER TABLE "EventKindField" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EventKindField" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EventKindField";
CREATE POLICY tenant_isolation ON "EventKindField" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );

ALTER TABLE "EventFieldValue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EventFieldValue" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EventFieldValue";
CREATE POLICY tenant_isolation ON "EventFieldValue" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );
