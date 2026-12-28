-- Territories drawn as a zone: how the territories of each kind are made, and the zone of a territory. Expand only: a
-- column with a default and a nullable one, which the previous image never reads. Idempotent.

DO $$ BEGIN
  CREATE TYPE "TerritoryKindMode" AS ENUM ('entrance', 'zone');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "TerritoryKind" ADD COLUMN IF NOT EXISTS "mode" "TerritoryKindMode" NOT NULL DEFAULT 'entrance';

ALTER TABLE "Territory" ADD COLUMN IF NOT EXISTS "zone" JSONB;
