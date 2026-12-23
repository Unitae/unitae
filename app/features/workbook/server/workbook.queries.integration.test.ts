import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { Workbook } from '~/features/workbook/model/workbook.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// The kept workbooks read back: the newest issue holding a week wins, every covered week is listed, and one
// congregation never sees another's (RLS). Invented themes only. Against the database, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { saveWorkbook } = await import('./save-workbook.server')
const { findWorkbookWeek, listKeptIssueWeekStarts, listWorkbookWeekStarts } = await import('./workbook.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

function part(number: number, title: string) {
  return { number, section: 'treasures', title, minutes: 10, kind: 'talk' } as const
}

function workbookOf(issue: string, starts: string[], title = 'Sujet imaginaire'): Workbook & { unreadWeeks: string[] } {
  return {
    issue,
    language: 'fr',
    unreadWeeks: [],
    weeks: starts.map(start => ({
      start,
      reading: 'LIVRE IMAGINAIRE 1-2',
      parts: [part(1, title), part(2, 'Autre sujet imaginaire')],
    })),
  }
}

/** Runs fn in a congregation of its own (scoped to it), then rolls back. */
async function inCongregation(fn: (db: TransactionClient, congregationId: number, actorId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `workbook-queries-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await fn(tx as unknown as TransactionClient, congregationId, actorId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('workbook queries', () => {
  it('answers the newest issue holding a week, and lists every covered week', async () => {
    await inCongregation(async (db, congregationId, actorId) => {
      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-01', '2031-09-08']), congregationId, actorId)
      await saveWorkbook(
        db,
        workbookOf('2031-11', ['2031-09-08', '2031-11-03'], 'Plus récent'),
        congregationId,
        actorId,
      )

      const shared = await findWorkbookWeek(db, '2031-09-08')
      expect(shared?.issue).toBe('2031-11')
      expect(shared?.week.parts[0]?.title).toBe('Plus récent')
      expect((await findWorkbookWeek(db, '2031-09-01'))?.issue).toBe('2031-09')
      expect(await listWorkbookWeekStarts(db)).toEqual(['2031-09-01', '2031-09-08', '2031-11-03'])
    })
  })

  it('keeps each congregation’s workbooks to itself, inside one transaction', async () => {
    // One transaction, so the other congregation's rows are visible to it at all: only RLS can hide them. The queries
    // must run as the non-superuser runtime role, which RLS binds (a superuser or BYPASSRLS role would see them).
    await inCongregation(async (db, congregationId, actorId) => {
      const roles = await db.$queryRawUnsafe<{ rolsuper: boolean; rolbypassrls: boolean }[]>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      )
      expect(roles).toEqual([{ rolsuper: false, rolbypassrls: false }])

      const otherCongregation = (
        await db.congregation.create({
          data: { name: `wb-other-${congregationId}`, slug: `wb-other-${congregationId}`, active: true },
        })
      ).id
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(otherCongregation)}'`)
      const otherActor = (
        await db.userAccount.create({
          data: { email: `other-${congregationId}@test.com`, password: 'x', congregationId: otherCongregation },
        })
      ).id
      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-15']), otherCongregation, otherActor)

      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await saveWorkbook(db, workbookOf('2031-10', ['2031-10-06']), congregationId, actorId)

      // Seen from this congregation: its own week only, whatever the other one holds.
      expect(await listWorkbookWeekStarts(db)).toEqual(['2031-10-06'])
      expect(await listKeptIssueWeekStarts(db)).toEqual([{ issue: '2031-10', starts: ['2031-10-06'] }])
      expect(await findWorkbookWeek(db, '2031-09-15')).toBeNull()

      // And seen from the other one, the reverse.
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(otherCongregation)}'`)
      expect(await listWorkbookWeekStarts(db)).toEqual(['2031-09-15'])
      expect(await findWorkbookWeek(db, '2031-10-06')).toBeNull()
    })
  })
})
