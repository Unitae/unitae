-- The meeting weeks of a workbook's issue that could not be read from its PDF (ISO Mondays), so a week the issue lists
-- here is told apart from a week the issue does not cover at all. Expand only: one new column with an empty default,
-- nothing the previous image reads or writes. Idempotent.

ALTER TABLE "Workbook" ADD COLUMN IF NOT EXISTS "unreadWeeks" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
