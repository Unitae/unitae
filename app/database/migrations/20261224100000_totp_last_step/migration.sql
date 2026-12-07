-- Last accepted TOTP time step per account, so a code is accepted once (see acceptTotpStep). Nullable: no backfill, an
-- account has no step until a code of its own is accepted (at login, on the Security page, or to confirm an
-- enrolment). Plain DDL, no row-level security.

ALTER TABLE "UserAccount" ADD COLUMN "twoFactorLastStep" INTEGER;
