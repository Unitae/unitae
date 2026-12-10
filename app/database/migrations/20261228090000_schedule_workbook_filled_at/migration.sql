-- When the midweek workbook's proposal was applied to a programme (null until then), so the programmes list offers
-- « Remplir avec le cahier » only while it is null. Expand only: one nullable column nothing previous image reads.
-- Idempotent.
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "workbookFilledAt" TIMESTAMP(3);
