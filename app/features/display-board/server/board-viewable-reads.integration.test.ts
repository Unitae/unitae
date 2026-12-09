import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// The board's viewable documents, as its viewers and thumbnails read them: nothing for a document or a live document
// the congregation does not hold. Against the database, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const {
  findViewableBoardDocument,
  findViewableDynamicSettings,
  findViewableDynamicSettingsWithSection,
  findViewableThumbnailUri,
} = await import('./board-reading.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(
  run: (tx: Parameters<Parameters<typeof testDb.$transaction>[0]>[0], congregationId: number) => Promise<void>,
) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `board-viewable-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await run(tx, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('board viewable reads', () => {
  it('find no document, thumbnail or live document the congregation does not hold', async () => {
    await inCongregation(async (tx, congregationId) => {
      const scope = { documentId: -1, dynamicId: -1, userId: -1, congregationId }
      expect(await findViewableBoardDocument(tx, scope)).toBeNull()
      expect(await findViewableThumbnailUri(tx, scope)).toBeNull()
      expect(await findViewableDynamicSettings(tx, { ...scope, dynamicId: scope.dynamicId })).toBeNull()
      expect(await findViewableDynamicSettingsWithSection(tx, { ...scope, dynamicId: scope.dynamicId })).toBeNull()
    })
  })
})
