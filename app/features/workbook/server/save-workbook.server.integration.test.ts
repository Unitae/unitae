import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { Workbook } from '~/features/workbook/model/workbook.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// Keeping a read workbook for its weeks: saving an issue writes it, and saving it again replaces it. Invented themes
// only. Against the database, each case in a congregation of its own, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { saveWorkbook } = await import('./save-workbook.server')
const { findWorkbookWeek, listWorkbookWeekStarts } = await import('./workbook.queries')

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
      const stamp = `workbook-save-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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

describe('saveWorkbook', () => {
  it('keeps a saved workbook, found week by week', async () => {
    await inCongregation(async (db, congregationId, actorId) => {
      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-01', '2031-09-08']), congregationId, actorId)

      const found = await findWorkbookWeek(db, '2031-09-08')
      expect(found?.issue).toBe('2031-09')
      expect(found?.week.start).toBe('2031-09-08')
      expect(found?.week.parts.map(p => p.title)).toEqual(['Sujet imaginaire', 'Autre sujet imaginaire'])
      expect(await findWorkbookWeek(db, '2031-09-15')).toBeNull()
    })
  })

  it('replaces the issue when it is saved again', async () => {
    await inCongregation(async (db, congregationId, actorId) => {
      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-01']), congregationId, actorId)
      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-01'], 'Titre remplacé'), congregationId, actorId)

      const found = await findWorkbookWeek(db, '2031-09-01')
      expect(found?.week.parts[0]?.title).toBe('Titre remplacé')
      expect(await listWorkbookWeekStarts(db)).toEqual(['2031-09-01'])
    })
  })

  it('keeps the weeks it could not read, and saving the issue again replaces that list too', async () => {
    await inCongregation(async (db, congregationId, actorId) => {
      await saveWorkbook(
        db,
        { ...workbookOf('2031-09', ['2031-09-01']), unreadWeeks: ['2031-09-08'] },
        congregationId,
        actorId,
      )
      expect((await db.workbook.findFirst({ where: { issue: '2031-09' } }))?.unreadWeeks).toEqual(['2031-09-08'])

      await saveWorkbook(db, workbookOf('2031-09', ['2031-09-01']), congregationId, actorId)
      expect((await db.workbook.findFirst({ where: { issue: '2031-09' } }))?.unreadWeeks).toEqual([])
    })
  })
})
