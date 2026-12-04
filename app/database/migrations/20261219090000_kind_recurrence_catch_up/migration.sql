-- No change in what any kind repeats (plan 8a-3a, T9): from this image on the recurring-events job reads repetitions
-- only, never a kind's own weekday, hours and mark. What the previous image's job would still do from them is done here,
-- once: a recurring kind holding no repetition gets its first, as planKindRule makes it (at its weekday and hours, from
-- its first event when that is past, else today, in its congregation's zone, carrying its mark, for whom the kind is
-- by default), and a kind's only repetition with no mark of its own takes the kind's, the later of the two being what
-- that job reads. A kind it could not read (a weekday other than 0 to 6, hours that are not HH:MM on a kind of hours)
-- gets nothing, as the job skips it. One statement, so the kinds stay locked while it writes: the previous image's job,
-- still running, locks a kind's row before giving it a repetition, and what it gave is seen after the wait. Idempotent:
-- a kind holding a repetition gets none, and a mark is only ever filled.

DO $$
BEGIN
  -- 1. The kinds concerned, locked as the job locks one.
  PERFORM 1 FROM "EventTemplate" k
  WHERE k."key" <> 'freeform'
    AND (
      (k."weekDay" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "RecurrenceRule" r WHERE r."eventKindId" = k."id"))
      OR (k."generatedUntil" IS NOT NULL
        AND (SELECT count(*) FROM "RecurrenceRule" r WHERE r."eventKindId" = k."id") = 1
        AND EXISTS (SELECT 1 FROM "RecurrenceRule" r WHERE r."eventKindId" = k."id" AND r."generatedUntil" IS NULL))
    )
  ORDER BY k."id"
  FOR UPDATE OF k;

  -- 2. Each recurring kind holding no repetition, its first, and for whom the kind is by default.
  WITH created AS (
    INSERT INTO "RecurrenceRule" (
      "eventKindId", "weekDay", "startTime", "endTime", "validFrom", "generatedUntil", "restricted",
      "congregationId", "updatedAt"
    )
    SELECT
      k."id",
      k."weekDay",
      k."startTime",
      k."endTime",
      CASE WHEN f."firstDay" IS NOT NULL AND f."firstDay" < t."today" THEN f."firstDay" ELSE t."today" END,
      k."generatedUntil",
      k."restricted",
      k."congregationId",
      CURRENT_TIMESTAMP
    FROM "EventTemplate" k
    JOIN "Congregation" c ON c."id" = k."congregationId"
    -- A zone Postgres does not know (a restored archive, a hand edit) reads as the column's default: it must not stop
    -- the migration.
    CROSS JOIN LATERAL (
      SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names n WHERE n."name" = c."timezone")
        THEN c."timezone" ELSE 'Europe/Paris' END AS "zone"
    ) z
    CROSS JOIN LATERAL (SELECT to_char((now() AT TIME ZONE z."zone")::date, 'YYYY-MM-DD') AS "today") t
    CROSS JOIN LATERAL (
      SELECT to_char((min(e."startDate") AT TIME ZONE 'UTC' AT TIME ZONE z."zone")::date, 'YYYY-MM-DD') AS "firstDay"
      FROM "Event" e
      WHERE e."templateId" = k."id"
    ) f
    WHERE k."key" <> 'freeform'
      AND k."weekDay" BETWEEN 0 AND 6
      AND (k."wholeDays" OR (k."startTime" ~ '^([01]\d|2[0-3]):[0-5]\d$' AND k."endTime" ~ '^([01]\d|2[0-3]):[0-5]\d$'))
      AND NOT EXISTS (SELECT 1 FROM "RecurrenceRule" r WHERE r."eventKindId" = k."id")
    RETURNING "id", "eventKindId", "congregationId"
  )
  INSERT INTO "EventAudience" ("recurrenceRuleId", "groupId", "roleId", "memberId", "congregationId")
  SELECT created."id", a."groupId", a."roleId", a."memberId", created."congregationId"
  FROM created
  JOIN "EventAudience" a ON a."eventKindId" = created."eventKindId";

  -- 3. A kind's only repetition with no mark of its own: the kind's, as the job reads it.
  UPDATE "RecurrenceRule" r
  SET "generatedUntil" = k."generatedUntil", "updatedAt" = CURRENT_TIMESTAMP
  FROM "EventTemplate" k
  WHERE k."id" = r."eventKindId"
    AND r."generatedUntil" IS NULL
    AND k."generatedUntil" IS NOT NULL
    AND (SELECT count(*) FROM "RecurrenceRule" o WHERE o."eventKindId" = k."id") = 1;
END
$$;
