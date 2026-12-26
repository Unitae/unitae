-- When a student became a publisher, so that no monthly report is expected for the months before.
-- NULL for everyone already there: no backfill, and the deployed image, which never reads the column,
-- keeps working against it.
ALTER TABLE "Member" ADD COLUMN "publisherSince" TIMESTAMP(3);
