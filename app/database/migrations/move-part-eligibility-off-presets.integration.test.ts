import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the
// schema owner, and this test recreates a dropped table, which the RLS-bound
// runtime role cannot do.
const adapter = new PrismaPg({
  connectionString: process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const MIGRATION_SQL = resolve(import.meta.dirname, '20260824000000_move_part_eligibility_off_presets', 'migration.sql')

// The table as it stood before this migration dropped it, copied from
// 20260821000000_add_part_preset. Without it there is no "before" to migrate.
const RECREATE_DROPPED_TABLE = `
  CREATE TABLE "PartPresetAllowedRole" (
    "presetId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL,
    "asKind" TEXT NOT NULL,
    "congregationId" INTEGER NOT NULL,
    CONSTRAINT "PartPresetAllowedRole_pkey" PRIMARY KEY ("presetId","roleId","asKind")
  )
`

/**
 * The real migration file, split into statements.
 *
 * Reading the shipped artifact rather than a paraphrase is the point: a test
 * that re-typed the SQL would keep passing after someone edited the file.
 */
function migrationStatements(): string[] {
  return readFileSync(MIGRATION_SQL, 'utf8')
    .split('\n')
    .filter(line => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map(statement => statement.trim())
    .filter(statement => statement.length > 0)
}

/** Thrown to roll the fixture back; every assertion runs on captured values. */
class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Captured {
  roleFromKindId: number
  roleFromPartId: number
  templateSpeaker: number[]
  templateReaderUntouchedByKind: number[]
  templateNoPreset: number[]
  eventSpeaker: number[]
  mergedKeys: string[]
  customPresetSurvives: number
  legacyPresetsGone: number
}

async function runMigrationOverFixture(): Promise<Captured> {
  let captured: Captured | undefined

  try {
    await testDb.$transaction(
      async tx => {
        // The programme's part tables are dropped by PR 9e-2: stand-ins, written as raw SQL below.
        await applyStandIns(tx, 'templatePart', 'eventPart', 'templatePartAllowedRole', 'eventPartAllowedRole')
        const insertPart = async (name: string, order: number, templateId: number, presetId: number | null) => {
          const [row] = await tx.$queryRaw<{ id: number }[]>`
            INSERT INTO "TemplatePart" ("name", "order", "templateId", "presetId", "congregationId")
            VALUES (${name}, ${order}, ${templateId}, ${presetId}, ${congregationId}) RETURNING "id"`
          return { id: row.id }
        }
        const stamp = `mig-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregation = await tx.congregation.create({
          data: { name: stamp, slug: stamp, active: true },
        })
        const congregationId = congregation.id

        const roleFromKind = await tx.role.create({
          data: { key: `${stamp}-kind`, name: 'Depuis le type', isBuiltIn: false, congregationId },
        })
        const roleFromPart = await tx.role.create({
          data: { key: `${stamp}-part`, name: 'Depuis la partie', isBuiltIn: false, congregationId },
        })

        const gems = await tx.partPreset.create({
          data: { key: 'spiritual-gems', scope: 'part', isSystem: true, congregationId },
        })
        const christianLife = await tx.partPreset.create({
          data: { key: 'christian-life-talk', scope: 'part', isSystem: true, congregationId },
        })
        const custom = await tx.partPreset.create({
          data: { key: 'spiritual-gems-2', name: 'Mon type', scope: 'part', isSystem: false, congregationId },
        })

        const template = await tx.eventTemplate.create({
          data: { name: stamp, key: `${stamp}-tpl`, congregationId },
        })
        const author = await tx.userAccount.create({
          data: {
            email: `${stamp}@test.invalid`,
            password: 'hashed',
            firstname: 'Mig',
            lastname: 'Ration',
            active: true,
            congregationId,
          },
        })
        const event = await tx.event.create({
          data: {
            name: stamp,
            startDate: new Date('2026-01-01T19:00:00Z'),
            endDate: new Date('2026-01-01T21:00:00Z'),
            templateId: template.id,
            createdById: author.id,
            congregationId,
          },
        })

        // The kind restricts this slot, so under the old rule the kind's list
        // was the answer and the part's own row lay dormant.
        const partKindWins = await insertPart('A', 1, template.id, gems.id)
        // The kind says nothing about the reader slot, so the part's own row
        // was already the answer and has to survive untouched.
        const partReaderOwn = await insertPart('B', 2, template.id, gems.id)
        const partNoPreset = await insertPart('C', 3, template.id, null)
        const [eventPartRow] = await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO "EventPart" ("name", "order", "eventId", "presetId", "congregationId")
          VALUES ('D', 1, ${event.id}, ${christianLife.id}, ${congregationId}) RETURNING "id"`
        const eventPart = { id: eventPartRow.id }

        await tx.$executeRaw`INSERT INTO "TemplatePartAllowedRole" ("partId", "roleId", "asKind", "congregationId")
          VALUES (${partKindWins.id}, ${roleFromPart.id}, 'speaker', ${congregationId}),
                 (${partReaderOwn.id}, ${roleFromPart.id}, 'reader', ${congregationId}),
                 (${partNoPreset.id}, ${roleFromPart.id}, 'speaker', ${congregationId})`
        await tx.$executeRaw`INSERT INTO "EventPartAllowedRole" ("eventPartId", "roleId", "asKind", "congregationId")
          VALUES (${eventPart.id}, ${roleFromPart.id}, 'speaker', ${congregationId})`

        await tx.$executeRawUnsafe(RECREATE_DROPPED_TABLE)
        await tx.$executeRawUnsafe(
          `INSERT INTO "PartPresetAllowedRole" ("presetId", "roleId", "asKind", "congregationId")
           VALUES ($1, $2, 'speaker', $3), ($4, $2, 'speaker', $3)`,
          gems.id,
          roleFromKind.id,
          congregationId,
          christianLife.id,
        )

        for (const statement of migrationStatements()) {
          await tx.$executeRawUnsafe(statement)
        }

        const rolesOf = async (
          table: 'TemplatePartAllowedRole' | 'EventPartAllowedRole',
          key: string,
          id: number,
          kind: string,
        ) =>
          (
            await tx.$queryRawUnsafe<{ roleId: number }[]>(
              `SELECT "roleId" FROM "${table}" WHERE "${key}" = $1 AND "asKind" = $2`,
              id,
              kind,
            )
          ).map(r => r.roleId)
        const speakerRoles = (partId: number) => rolesOf('TemplatePartAllowedRole', 'partId', partId, 'speaker')

        const merged = await tx.partPreset.findMany({
          where: { congregationId, id: { not: custom.id } },
          select: { key: true },
        })

        captured = {
          roleFromKindId: roleFromKind.id,
          roleFromPartId: roleFromPart.id,
          templateSpeaker: await speakerRoles(partKindWins.id),
          templateReaderUntouchedByKind: await rolesOf('TemplatePartAllowedRole', 'partId', partReaderOwn.id, 'reader'),
          templateNoPreset: await speakerRoles(partNoPreset.id),
          eventSpeaker: await rolesOf('EventPartAllowedRole', 'eventPartId', eventPart.id, 'speaker'),
          mergedKeys: merged.map(p => p.key).sort(),
          customPresetSurvives: await tx.partPreset.count({ where: { id: custom.id } }),
          legacyPresetsGone: await tx.partPreset.count({
            where: { congregationId, key: { in: ['spiritual-gems', 'spiritual-pearls', 'christian-life-talk'] } },
          }),
        }

        // Everything above, including the recreated table, unwinds here.
        throw new Rollback()
      },
      { timeout: 25_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }

  if (!captured) throw new Error('fixture never ran')
  return captured
}

describe('20260824000000_move_part_eligibility_off_presets', () => {
  it('materializes the eligibility each part actually resolved to, and merges the midweek kinds', async () => {
    const result = await runMigrationOverFixture()

    // The kind's list decided this slot before, so it must be the part's now:
    // the kind's role, and specifically NOT the dormant one the part carried.
    expect(result.templateSpeaker).toEqual([result.roleFromKindId])

    // The kind restricted nobody here, so the part's own row was already the
    // answer. Losing it would widen the slot to every member.
    expect(result.templateReaderUntouchedByKind).toEqual([result.roleFromPartId])

    // No kind, nothing to resolve, nothing to change.
    expect(result.templateNoPreset).toEqual([result.roleFromPartId])

    // Event parts resolve by the same rule as template parts.
    expect(result.eventSpeaker).toEqual([result.roleFromKindId])

    // The three midweek kinds collapse to one, and the parts that used them
    // are repointed rather than orphaned.
    expect(result.mergedKeys).toEqual(['midweek-talk'])
    expect(result.legacyPresetsGone).toBe(0)

    // A congregation's own kind is not system-seeded and must not be folded.
    expect(result.customPresetSurvives).toBe(1)
  })
})
