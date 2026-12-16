-- "Hide details": an account's pushes say only that a notification arrived. Expand only: a column with a default, which
-- the previous image never reads. Idempotent.

ALTER TABLE "UserAccount" ADD COLUMN IF NOT EXISTS "pushHidesDetails" BOOLEAN NOT NULL DEFAULT false;
