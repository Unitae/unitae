-- A meeting added from the attendance page to record its counts (« attendance »): a past meeting nobody created, made
-- with no schedule and belonging to no repetition. No change in what anyone may do, and no row changes.
ALTER TABLE "Event" DROP CONSTRAINT IF EXISTS "Event_origin_check";
ALTER TABLE "Event" ADD CONSTRAINT "Event_origin_check" CHECK ("origin" IN ('job', 'manual', 'import', 'attendance'));
