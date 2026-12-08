-- Gives each meeting the format its « Format » question says: « Présentiel », « Sur place » or « En présentiel » is
-- on-site; « Hybride » is hybrid; « Zoom », « Visioconférence », « En ligne » or « Distanciel » is remote. Contract: no
-- meeting or repetition loses a format it has, no answer is deleted, and an answer that maps to nothing leaves the
-- meeting unset. The question itself and its answers stay: admins remove the question themselves. Only a meeting of the
-- kind that asks the question is read (its own kind, same congregation), a label matches case-, accent- and
-- space-insensitively, and when a kind asks two such questions the lowest-numbered one that maps decides. Writes only
-- « format »: no trigger watches it, so contentChangedAt is left alone, which keeps an untouched meeting untouched.
-- A repetition takes the one format all its mapped meetings agree on (meetings with no mapped answer do not count);
-- when they disagree, or none maps, it stays unset. Taking it means the backfilled meetings are not read as overrides of
-- their repetition. Idempotent: a meeting or repetition already holding a format is skipped.

-- 1. The meetings: the answers to a « Format » question, normalised, for the meetings of the kind that asks it.
WITH normalised AS (
    SELECT fv."eventId",
           f.id AS "fieldId",
           translate(lower(btrim(fv.value)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') AS answer
    FROM "EventFieldValue" fv
    JOIN "EventKindField" f ON f.id = fv."fieldId"
    JOIN "Event" ev ON ev.id = fv."eventId"
    WHERE f."eventKindId" = ev."templateId"
      AND f."congregationId" = ev."congregationId"
      AND translate(lower(btrim(f.name)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') = 'format'
),
-- 2. The first mapped answer of each meeting, by question order; an answer that maps to nothing is not in this list.
mapped AS (
    SELECT DISTINCT ON (n."eventId")
           n."eventId",
           CASE
               WHEN n.answer IN ('presentiel', 'sur place', 'en presentiel') THEN 'on-site'
               WHEN n.answer = 'hybride' THEN 'hybrid'
               WHEN n.answer IN ('zoom', 'visioconference', 'en ligne', 'distanciel') THEN 'remote'
           END::"EventFormat" AS format
    FROM normalised n
    WHERE n.answer IN ('presentiel', 'sur place', 'en presentiel', 'hybride',
                       'zoom', 'visioconference', 'en ligne', 'distanciel')
    ORDER BY n."eventId", n."fieldId"
)
-- 3. Written only where the meeting has no format yet.
UPDATE "Event" ev
SET "format" = mapped.format
FROM mapped
WHERE ev.id = mapped."eventId"
  AND ev."format" IS NULL;

-- 4. The repetitions: the same mapping, read again from the answers, grouped by repetition. A repetition takes a format
-- only when its mapped meetings agree on exactly one value: no mapped meeting, or two values, leaves it unset.
WITH normalised AS (
    SELECT fv."eventId",
           f.id AS "fieldId",
           translate(lower(btrim(fv.value)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') AS answer
    FROM "EventFieldValue" fv
    JOIN "EventKindField" f ON f.id = fv."fieldId"
    JOIN "Event" ev ON ev.id = fv."eventId"
    WHERE f."eventKindId" = ev."templateId"
      AND f."congregationId" = ev."congregationId"
      AND translate(lower(btrim(f.name)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') = 'format'
),
mapped AS (
    SELECT DISTINCT ON (n."eventId")
           n."eventId",
           CASE
               WHEN n.answer IN ('presentiel', 'sur place', 'en presentiel') THEN 'on-site'
               WHEN n.answer = 'hybride' THEN 'hybrid'
               WHEN n.answer IN ('zoom', 'visioconference', 'en ligne', 'distanciel') THEN 'remote'
           END::"EventFormat" AS format
    FROM normalised n
    WHERE n.answer IN ('presentiel', 'sur place', 'en presentiel', 'hybride',
                       'zoom', 'visioconference', 'en ligne', 'distanciel')
    ORDER BY n."eventId", n."fieldId"
),
agreed AS (
    SELECT ev."recurrenceRuleId" AS rule_id,
           MIN(mapped.format::text)::"EventFormat" AS format
    FROM mapped
    JOIN "Event" ev ON ev.id = mapped."eventId"
    WHERE ev."recurrenceRuleId" IS NOT NULL
    GROUP BY ev."recurrenceRuleId"
    HAVING COUNT(DISTINCT mapped.format) = 1
)
UPDATE "RecurrenceRule" r
SET "format" = agreed.format
FROM agreed
WHERE r.id = agreed.rule_id
  AND r."format" IS NULL;
