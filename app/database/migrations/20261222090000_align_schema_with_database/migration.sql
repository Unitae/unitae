-- Make the database match schema.prisma again, with no change in what any role can do.
--
-- Three things had drifted, found by `prisma migrate diff --from-config-datasource`:
--
-- 1. `updatedAt` is `@updatedAt`, which Prisma maintains in the client. Three tables still
--    carried a database default from the migrations that first created them. Raw SQL inserts
--    must pass the value explicitly (see 20260830000000_add_service_committee_roles), so the
--    default goes.
-- 2. `UserAccount` was renamed from `User`, but its congregation foreign key kept the old name.
--    Renaming the constraint is a catalogue change only.
-- 3. `Role_organigram_idx` was created partial (`WHERE "showInOrganigram"`, 20260828000000).
--    Prisma cannot declare a partial index in schema.prisma, so the index is rebuilt in full.
--    The table is small and the chart reads by (congregationId, parentRoleId) either way.

ALTER TABLE "Congregation" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "PublisherGroup" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "UserAccount" ALTER COLUMN "updatedAt" DROP DEFAULT;

ALTER TABLE "UserAccount" RENAME CONSTRAINT "User_congregationId_fkey" TO "UserAccount_congregationId_fkey";

DROP INDEX IF EXISTS "Role_organigram_idx";
CREATE INDEX "Role_organigram_idx" ON "Role" ("congregationId", "parentRoleId");
