-- Event kinds may last whole days (spec D14, D59): a number of days by default, no hours. A kind lasting several days is
-- never counted in attendance (D23). Events carry whether they are whole days, copied from their kind at creation. No
-- data changes: every kind stays a moment in the day, every event keeps its hours.
ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "wholeDays" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "durationDays" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "allDay" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EventTemplate" DROP CONSTRAINT IF EXISTS "EventTemplate_durationDays_check";
ALTER TABLE "EventTemplate"
  ADD CONSTRAINT "EventTemplate_durationDays_check"
  CHECK ("durationDays" BETWEEN 1 AND 31 AND ("wholeDays" OR "durationDays" = 1));

ALTER TABLE "EventTemplate" DROP CONSTRAINT IF EXISTS "EventTemplate_attendance_one_day_check";
ALTER TABLE "EventTemplate"
  ADD CONSTRAINT "EventTemplate_attendance_one_day_check"
  CHECK ("attendanceKind" = 'none' OR "durationDays" = 1);
