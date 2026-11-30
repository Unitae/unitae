-- A kind's schedule template may be filled in the event form (spec D59, « Dans le formulaire »).
-- Expand-only and idempotent: one column, false for every existing link.
ALTER TABLE "EventKindScheduleTemplate" ADD COLUMN IF NOT EXISTS "inForm" BOOLEAN NOT NULL DEFAULT false;
