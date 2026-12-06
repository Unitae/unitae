/**
 * Stand-ins for what PR 9e-2 drops: the ten old programme tables, `Event.status`, the kind's five
 * recurrence columns, the legacy mirror keys and `TemplateItem.templateId`.
 *
 * CI applies every migration before the suite runs, so a migration test whose migration still reads
 * one of these would find it gone once 9e-2 lands. Each statement here recreates just that shape,
 * with the real types, for the length of a test transaction:
 *
 * - `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` are no-ops while the real table or
 *   column exists, so the suite behaves the same before and after the drop.
 * - No foreign keys to the dropped tables or to a congregation: a fixture must not depend on rows the drop removes.
 *   The Role foreign keys of the allowed-role and responsible tables are kept, ON DELETE CASCADE as the real ones
 *   are, because Role survives PR 9e-2 and a role's deletion has to take these rows the same way.
 * - Only ever executed inside the test's transaction, which the fixture rolls back. Nothing here drops
 *   a table or a column: `withoutOwnerCheck` only lifts a check the replayed migrations never met.
 */

export const STAND_INS = {
  templatePart: `CREATE TABLE IF NOT EXISTS "TemplatePart" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "section" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL,
    "durationMin" INTEGER,
    "templateId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "track" TEXT NOT NULL DEFAULT '',
    "allowExternalSpeaker" BOOLEAN NOT NULL DEFAULT false,
    "trackOrder" INTEGER,
    "speakerLabel" TEXT,
    "readerLabel" TEXT,
    "presetId" INTEGER,
    "scheduleTemplateId" INTEGER
  )`,
  templateServicePart: `CREATE TABLE IF NOT EXISTS "TemplateServicePart" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "templateId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "presetId" INTEGER,
    "order" INTEGER NOT NULL DEFAULT 0,
    "scheduleTemplateId" INTEGER
  )`,
  eventPart: `CREATE TABLE IF NOT EXISTS "EventPart" (
    "id" SERIAL PRIMARY KEY,
    "topic" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "hasConflict" BOOLEAN NOT NULL DEFAULT false,
    "eventId" INTEGER NOT NULL,
    "partId" INTEGER,
    "assigneeId" INTEGER,
    "assistantId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "section" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL DEFAULT 0,
    "durationMin" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "track" TEXT NOT NULL DEFAULT '',
    "allowExternalSpeaker" BOOLEAN NOT NULL DEFAULT false,
    "trackOrder" INTEGER,
    "externalSpeakerId" INTEGER,
    "speakerLabel" TEXT,
    "readerLabel" TEXT,
    "presetId" INTEGER,
    "scheduleId" INTEGER
  )`,
  eventServicePart: `CREATE TABLE IF NOT EXISTS "EventServicePart" (
    "id" SERIAL PRIMARY KEY,
    "note" TEXT NOT NULL DEFAULT '',
    "hasConflict" BOOLEAN NOT NULL DEFAULT false,
    "eventId" INTEGER NOT NULL,
    "servicePartId" INTEGER,
    "assigneeId" INTEGER,
    "congregationId" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "presetId" INTEGER,
    "order" INTEGER NOT NULL DEFAULT 0,
    "scheduleId" INTEGER
  )`,
  templatePartAllowedRole: `CREATE TABLE IF NOT EXISTS "TemplatePartAllowedRole" (
    "partId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL REFERENCES "Role" ("id") ON DELETE CASCADE,
    "asKind" TEXT NOT NULL,
    "congregationId" INTEGER NOT NULL,
    PRIMARY KEY ("partId", "roleId", "asKind")
  )`,
  eventPartAllowedRole: `CREATE TABLE IF NOT EXISTS "EventPartAllowedRole" (
    "eventPartId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL REFERENCES "Role" ("id") ON DELETE CASCADE,
    "asKind" TEXT NOT NULL,
    "congregationId" INTEGER NOT NULL,
    PRIMARY KEY ("eventPartId", "roleId", "asKind")
  )`,
  templateServicePartAllowedRole: `CREATE TABLE IF NOT EXISTS "TemplateServicePartAllowedRole" (
    "servicePartId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL REFERENCES "Role" ("id") ON DELETE CASCADE,
    "congregationId" INTEGER NOT NULL,
    PRIMARY KEY ("servicePartId", "roleId")
  )`,
  eventServicePartAllowedRole: `CREATE TABLE IF NOT EXISTS "EventServicePartAllowedRole" (
    "eventServicePartId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL REFERENCES "Role" ("id") ON DELETE CASCADE,
    "congregationId" INTEGER NOT NULL,
    PRIMARY KEY ("eventServicePartId", "roleId")
  )`,
  templateResponsible: `CREATE TABLE IF NOT EXISTS "TemplateResponsible" (
    "id" SERIAL PRIMARY KEY,
    "templateId" INTEGER NOT NULL,
    "congregationId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL REFERENCES "Role" ("id") ON DELETE CASCADE,
    "scope" TEXT NOT NULL DEFAULT 'programme',
    CONSTRAINT "TemplateResponsible_scope_check" CHECK ("scope" IN ('programme', 'service'))
  )`,
  templateResponsibleScopeKey: `CREATE UNIQUE INDEX IF NOT EXISTS "TemplateResponsible_templateId_scope_congregationId_key"
    ON "TemplateResponsible" ("templateId", "scope", "congregationId")`,
  templatePartRoom: `CREATE TABLE IF NOT EXISTS "TemplatePartRoom" (
    "templatePartId" INTEGER NOT NULL,
    "roomId" INTEGER NOT NULL,
    "congregationId" INTEGER NOT NULL,
    PRIMARY KEY ("templatePartId", "roomId")
  )`,
  eventStatus: `ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'draft'`,
  kindRecurrence: [
    `ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "weekDay" INTEGER`,
    `ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "isRecurring" BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "startTime" TEXT NOT NULL DEFAULT '19:00'`,
    `ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "endTime" TEXT NOT NULL DEFAULT '21:00'`,
    `ALTER TABLE "EventTemplate" ADD COLUMN IF NOT EXISTS "generatedUntil" TEXT`,
  ],
  templateItemTemplateId: `ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "templateId" INTEGER`,
  // The owner check came with 20261220090000, after the migrations whose backfills a test replays over the whole
  // database (add_schedules, catch_up_schedules). Their step deleting the schedule templates no kind uses takes the
  // schedule template off any template item other suites left in one, which then has no owner: lifted for the
  // transaction, as those migrations ran without it.
  withoutOwnerCheck: `ALTER TABLE "TemplateItem" DROP CONSTRAINT IF EXISTS "TemplateItem_owner_check"`,
  // PR 9e-2 makes these NOT NULL. A catch-up fixture writes what an older image left without them: lifted for the
  // transaction only (the shipped migration has already run on the database a suite starts from).
  nullableSchedules: [
    `ALTER TABLE "Item" ALTER COLUMN "scheduleId" DROP NOT NULL`,
    `ALTER TABLE "TemplateItem" ALTER COLUMN "scheduleTemplateId" DROP NOT NULL`,
  ],
  legacyKeys: [
    `ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "legacyPartId" INTEGER`,
    `ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "legacyServiceId" INTEGER`,
    `ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "legacyPartId" INTEGER`,
    `ALTER TABLE "TemplateItem" ADD COLUMN IF NOT EXISTS "legacyServiceId" INTEGER`,
    // ON CONFLICT targets in the backfills: the same unique indexes the real columns carry.
    `CREATE UNIQUE INDEX IF NOT EXISTS "Item_legacyPartId_key" ON "Item" ("legacyPartId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "Item_legacyServiceId_key" ON "Item" ("legacyServiceId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "TemplateItem_legacyPartId_key" ON "TemplateItem" ("legacyPartId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "TemplateItem_legacyServiceId_key" ON "TemplateItem" ("legacyServiceId")`,
  ],
} as const

export type StandIn = keyof typeof STAND_INS

/** The statements that recreate the named shapes, in the order given. */
export function standInStatements(...names: StandIn[]): string[] {
  return names.flatMap(name => {
    const value = STAND_INS[name]
    return typeof value === 'string' ? [value] : [...value]
  })
}

/** Runs the named stand-ins on a transaction client. Call it first, inside the fixture. */
export async function applyStandIns(
  tx: { $executeRawUnsafe: (sql: string) => Promise<unknown> },
  ...names: StandIn[]
): Promise<void> {
  for (const statement of standInStatements(...names)) {
    await tx.$executeRawUnsafe(statement)
  }
}
