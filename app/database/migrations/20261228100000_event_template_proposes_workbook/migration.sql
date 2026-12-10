-- The midweek kinds that propose their workbook on creation: a meeting of such a kind whose programme qualifies is
-- offered « Cahier à valider » in the programmes list; nothing is applied automatically. Expand only: one column with a
-- default, nothing previous reads it. Idempotent.
ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "proposesWorkbook" BOOLEAN NOT NULL DEFAULT false;
