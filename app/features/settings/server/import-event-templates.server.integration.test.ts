import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'
import { writeNdjsonFile } from './ndjson-archive'

// A restore of event types against the database, where the real CHECK judges (D23): a type counted in attendance never
// lasts several days, whatever the archive. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { importEventTemplates } = await import('./import-event-templates.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('importEventTemplates against the database', () => {
  // An archive from before 2.29 says nothing of a type's length but may count it in attendance: a type that lasts several
  // days here comes back as one day, as Réglages would have it (D23), never a refused write.
  it('brings a several-day type back to one day when an older archive counts it in attendance', async () => {
    let after: { wholeDays: boolean; durationDays: number; attendanceKind: string } | undefined
    try {
      await testDb.$transaction(async tx => {
        const stamp = `import-kinds-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        await tx.eventTemplate.create({
          data: {
            name: 'Semaine spéciale',
            key: 'special-week',
            wholeDays: true,
            durationDays: 7,
            attendanceKind: 'none',
            congregationId,
          },
        })
        const zip = new JsZip()
        writeNdjsonFile(zip, 'programme-templates', [
          {
            id: 5,
            name: 'Semaine spéciale',
            key: 'special-week',
            description: '',
            weekDay: null,
            isRecurring: false,
            attendanceKind: 'midweek',
          },
        ])
        await importEventTemplates(zip, db, new EntityIdMap(), congregationId)
        after = await tx.eventTemplate.findFirstOrThrow({
          where: { key: 'special-week', congregationId },
          select: { wholeDays: true, durationDays: true, attendanceKind: true },
        })
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(after).toEqual({ wholeDays: true, durationDays: 1, attendanceKind: 'midweek' })
  })
})
