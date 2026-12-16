-- "Hide details": an account's pushes carry only the congregation's name and "New notification". Expand only: a column with a default, which
-- the previous image never reads. Idempotent.

ALTER TABLE "UserAccount" ADD COLUMN IF NOT EXISTS "pushHidesDetails" BOOLEAN NOT NULL DEFAULT false;
