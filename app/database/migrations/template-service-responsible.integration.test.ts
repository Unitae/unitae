import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner.
const adapter = new PrismaPg({
  connectionString: process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

// TemplateResponsible is dropped by PR 9e-2, so the table is read and written through raw SQL and
// recreated as a stand-in (stand-ins.ts) for the length of each fixture. Pure DDL is asserted against
// the constraints the stand-in carries, which are the migration's own.

/** Thrown to unwind the fixtures; every assertion runs on values captured before it. */
class Rollback extends Error {}

type Fixture = { congregationId: number; templateId: number; roleIds: number[] }

async function withFixture<T>(stampPrefix: string, fn: (tx: PrismaClient, f: Fixture) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(async tx => {
      await applyStandIns(tx, 'templateResponsible', 'templateResponsibleScopeKey')
      const stamp = `${stampPrefix}-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregation = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
      const template = await tx.eventTemplate.create({
        data: { name: stamp, key: `${stamp}-tpl`, congregationId: congregation.id },
      })
      const roles = await Promise.all(
        ['a', 'b'].map(suffix =>
          tx.role.create({ data: { key: `${stamp}-${suffix}`, isBuiltIn: false, congregationId: congregation.id } }),
        ),
      )

      result = await fn(tx as unknown as PrismaClient, {
        congregationId: congregation.id,
        templateId: template.id,
        roleIds: roles.map(r => r.id),
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return result as T
}

describe('20260901120000_template_service_responsible', () => {
  // The whole reason the unique index moved: before it, a template could name
  // one role, full stop.
  it('lets one template name a role per scope', async () => {
    const scopes = await withFixture('respscope', async (db, f) => {
      await db.$executeRawUnsafe(
        `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
         VALUES (${f.templateId}, ${f.roleIds[0]}, 'programme', ${f.congregationId}),
                (${f.templateId}, ${f.roleIds[1]}, 'service', ${f.congregationId})`,
      )
      const rows = await db.$queryRawUnsafe<{ scope: string }[]>(
        `SELECT "scope" FROM "TemplateResponsible" WHERE "templateId" = ${f.templateId}`,
      )
      return rows.map(r => r.scope).sort()
    })

    expect(scopes).toEqual(['programme', 'service'])
  })

  it('still refuses two roles in the same scope', async () => {
    const captured = await withFixture('respdup', async (db, f) => {
      await db.$executeRawUnsafe(
        `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
         VALUES (${f.templateId}, ${f.roleIds[0]}, 'service', ${f.congregationId})`,
      )
      try {
        await db.$executeRawUnsafe(
          `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
           VALUES (${f.templateId}, ${f.roleIds[1]}, 'service', ${f.congregationId})`,
        )
      } catch (error) {
        return { message: (error as Error).message }
      }
      return undefined
    })

    expect(captured, 'a second role slipped into the same scope').toBeDefined()
  })

  // An unrecognised scope is neither of the two the sync reads, so it would delegate
  // to nobody while looking assigned. It fails at the write.
  it('rejects a scope outside the catalogue', async () => {
    const captured = await withFixture('respchk', async (db, f) => {
      try {
        await db.$executeRawUnsafe(
          `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
           VALUES (${f.templateId}, ${f.roleIds[0]}, 'territories', ${f.congregationId})`,
        )
      } catch (error) {
        return { message: (error as Error).message }
      }
      return undefined
    })

    expect(captured, 'an arbitrary scope was accepted').toBeDefined()
    expect(captured?.message).toContain('TemplateResponsible_scope_check')
  })

  // Rows written before the migration were the whole-event delegation, and the
  // column default is what says so for every row the app writes without one.
  it('defaults an unspecified scope to the whole-event delegation', async () => {
    const scope = await withFixture('respdef', async (db, f) => {
      await db.$executeRawUnsafe(
        `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "congregationId")
         VALUES (${f.templateId}, ${f.roleIds[0]}, ${f.congregationId})`,
      )
      const rows = await db.$queryRawUnsafe<{ scope: string }[]>(
        `SELECT "scope" FROM "TemplateResponsible" WHERE "templateId" = ${f.templateId}`,
      )
      return rows[0]?.scope
    })

    expect(scope).toBe('programme')
  })
})

afterAll(async () => {
  await testDb.$disconnect()
})
