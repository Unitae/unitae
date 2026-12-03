-- Who an event is for (spec D35, D62): everyone, or publisher groups, roles and chosen people. An event, a repetition and
-- a kind's default each hold their own rows. « restricted » is stored apart from them: an audience whose groups, roles
-- and people are all gone stays private (user, 2026-12-03), where « no row » alone would show it to everyone. Expand
-- only: one new table and one defaulted column on three, so the previous image runs on it unaware; every event, kind
-- and repetition stays for everyone. Idempotent (IF NOT EXISTS, constraints and triggers dropped before they are added).

ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "restricted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RecurrenceRule" ADD COLUMN IF NOT EXISTS "restricted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "restricted" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "EventAudience" (
    "id" SERIAL NOT NULL,
    "eventId" INTEGER,
    "recurrenceRuleId" INTEGER,
    "eventKindId" INTEGER,
    "groupId" INTEGER,
    "roleId" INTEGER,
    "memberId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventAudience_pkey" PRIMARY KEY ("id")
);

-- One row per holder and who it is for: a unique index per pair, NULLs never clashing with each other.
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventId_groupId_key" ON "EventAudience"("eventId", "groupId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventId_roleId_key" ON "EventAudience"("eventId", "roleId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventId_memberId_key" ON "EventAudience"("eventId", "memberId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_recurrenceRuleId_groupId_key" ON "EventAudience"("recurrenceRuleId", "groupId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_recurrenceRuleId_roleId_key" ON "EventAudience"("recurrenceRuleId", "roleId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_recurrenceRuleId_memberId_key" ON "EventAudience"("recurrenceRuleId", "memberId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventKindId_groupId_key" ON "EventAudience"("eventKindId", "groupId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventKindId_roleId_key" ON "EventAudience"("eventKindId", "roleId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_eventKindId_memberId_key" ON "EventAudience"("eventKindId", "memberId");
CREATE INDEX IF NOT EXISTS "EventAudience_groupId_idx" ON "EventAudience"("groupId");
CREATE INDEX IF NOT EXISTS "EventAudience_roleId_idx" ON "EventAudience"("roleId");
CREATE INDEX IF NOT EXISTS "EventAudience_memberId_idx" ON "EventAudience"("memberId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventAudience_id_congregationId_key" ON "EventAudience"("id", "congregationId");

ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_eventId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_recurrenceRuleId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_recurrenceRuleId_fkey" FOREIGN KEY ("recurrenceRuleId") REFERENCES "RecurrenceRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_eventKindId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_eventKindId_fkey" FOREIGN KEY ("eventKindId") REFERENCES "EventTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_groupId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PublisherGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_roleId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_memberId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_congregationId_fkey";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Whose audience it is, one of the three, and who it is for, one of the three.
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_holder_check";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_holder_check" CHECK (num_nonnulls("eventId", "recurrenceRuleId", "eventKindId") = 1);
ALTER TABLE "EventAudience" DROP CONSTRAINT IF EXISTS "EventAudience_audience_check";
ALTER TABLE "EventAudience" ADD CONSTRAINT "EventAudience_audience_check" CHECK (num_nonnulls("groupId", "roleId", "memberId") = 1);

-- A midweek or weekend kind is the whole congregation's: its counts feed the averages and the S-88 (user, 2026-12-03).
-- A kind counted apart may be for some only.
ALTER TABLE "EventTemplate" DROP CONSTRAINT IF EXISTS "EventTemplate_restricted_check";
ALTER TABLE "EventTemplate" ADD CONSTRAINT "EventTemplate_restricted_check" CHECK (NOT ("restricted" AND "attendanceKind" IN ('midweek', 'weekend')));

ALTER TABLE "EventAudience" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EventAudience" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EventAudience";
CREATE POLICY tenant_isolation ON "EventAudience" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );

-- An audience a person changes on one event changes what it holds (plan T13): its rows join event_content_changed, and
-- so does the event's own mark, the only thing to change when its audience is gone. A repetition's rows and a kind's are
-- left out; a row going with its group, role or person is not a person's change. The function below is
-- 20261217090000_untouched_events' with those two tables' ways to their event.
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
  ELSIF TG_TABLE_NAME = 'EventAudience' AND TG_OP = 'DELETE' THEN
    IF OLD."groupId" IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "PublisherGroup" WHERE "id" = OLD."groupId") THEN
        RETURN NULL;
      END IF;
    END IF;
    IF OLD."roleId" IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "Role" WHERE "id" = OLD."roleId") THEN
        RETURN NULL;
      END IF;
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
  IF TG_TABLE_NAME = 'Event' THEN
    event_id := changed."id";
  ELSIF TG_TABLE_NAME IN ('Item', 'Schedule', 'EventFieldValue') THEN
    event_id := changed."eventId";
  ELSIF TG_TABLE_NAME = 'EventAudience' THEN
    -- A kind's or a repetition's row is no event's.
    IF changed."eventId" IS NULL THEN
      RETURN NULL;
    END IF;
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

DROP TRIGGER IF EXISTS "EventAudience_content_changed" ON "EventAudience";
CREATE TRIGGER "EventAudience_content_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "eventId", "groupId", "roleId", "memberId"
  ON "EventAudience" FOR EACH ROW EXECUTE FUNCTION "event_content_changed"();

-- Only a change: an event created restricted is not one a person changed.
DROP TRIGGER IF EXISTS "Event_content_changed" ON "Event";
CREATE TRIGGER "Event_content_changed"
  AFTER UPDATE OF "restricted" ON "Event" FOR EACH ROW
  WHEN (OLD."restricted" IS DISTINCT FROM NEW."restricted") EXECUTE FUNCTION "event_content_changed"();
