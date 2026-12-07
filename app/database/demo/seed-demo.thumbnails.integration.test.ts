import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { seedDemoCongregation } from './seed-demo'

// The demo's board PDFs get their thumbnails from the worker job a real upload is fed, never rendered in the
// seeding process (the web image has no pdftoppm). In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inRolledBackCongregation(
  run: (tx: PrismaClient, congregation: { id: number; name: string }) => Promise<void>,
) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `thumbs-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregation = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
        await run(tx as unknown as PrismaClient, congregation)
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('seedDemoCongregation board thumbnails', () => {
  it('hands every board PDF to the thumbnail job, with no thumbnail written yet', async () => {
    const enqueueThumbnail = vi.fn().mockResolvedValue(undefined)
    await inRolledBackCongregation(async (tx, congregation) => {
      await seedDemoCongregation(tx, congregation, { enqueueThumbnail })

      const documents = await tx.boardDocument.findMany({
        where: { congregationId: congregation.id },
        orderBy: { id: 'asc' },
        select: { id: true, uri: true, thumbnailUri: true },
      })
      expect(documents.length).toBeGreaterThan(0)
      expect(documents.every(document => document.thumbnailUri === null)).toBe(true)
      expect(enqueueThumbnail.mock.calls.map(([job]) => job)).toEqual(
        documents.map(document => ({
          congregationId: congregation.id,
          documentId: document.id,
          pdfStorageKey: document.uri,
        })),
      )
    })
  }, 120_000)

  it('still seeds the congregation when no job can be queued (a seed run without Redis or a worker)', async () => {
    const enqueueThumbnail = vi.fn().mockRejectedValue(new Error('Redis unavailable'))
    await inRolledBackCongregation(async (tx, congregation) => {
      await seedDemoCongregation(tx, congregation, { enqueueThumbnail })
      expect(await tx.boardDocument.count({ where: { congregationId: congregation.id } })).toBeGreaterThan(0)
    })
  }, 120_000)
})
