-- A new origin, `attendance`: a meeting that was never created in Unitae, added afterwards to record its counts, made
-- with no schedule. The constraint only widens: no row changes, and no change in what anyone may do.
ALTER TABLE "Event" DROP CONSTRAINT IF EXISTS "Event_origin_check";
ALTER TABLE "Event" ADD CONSTRAINT "Event_origin_check" CHECK ("origin" IN ('job', 'manual', 'import', 'attendance'));
