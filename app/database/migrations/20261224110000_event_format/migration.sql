-- A meeting's format: on site, hybrid, remote, or not set (null). Event.format is what the event holds; a repetition's
-- RecurrenceRule.format is copied onto each event the recurring-events job makes, and an event may change it for itself.
-- Nullable, no default, no backfill here: the answers to a « Format » question are mapped by the next migration. Plain
-- DDL, no row-level security.

-- CreateEnum
CREATE TYPE "EventFormat" AS ENUM ('on-site', 'hybrid', 'remote');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN "format" "EventFormat";

-- AlterTable
ALTER TABLE "RecurrenceRule" ADD COLUMN "format" "EventFormat";
