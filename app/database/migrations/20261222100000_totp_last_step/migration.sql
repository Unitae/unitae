-- Last accepted TOTP time step per account, so a code is accepted once (see acceptTotpStep). Nullable: no backfill, an
-- account that has not logged in with 2FA since this migration simply has no step yet. Plain DDL, no row-level security.

ALTER TABLE "UserAccount" ADD COLUMN "twoFactorLastStep" INTEGER;
