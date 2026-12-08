import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { displayState } from '~/features/display-board/model/display-state'
import { seedDemoCongregation } from './seed-demo'

// What a visitor finds on the demo's board: every document the seed writes is on it, the dynamic ones included. In a
// congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('seedDemoCongregation board', () => {
  it('shows every dynamic document on the board from the day the demo is built', async () => {
    const now = new Date('2026-12-08T09:00:00Z')
    let states: { title: string; kind: string }[] = []
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `board-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregation = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
          await seedDemoCongregation(tx as unknown as PrismaClient, congregation, {
            now,
            enqueueThumbnail: vi.fn().mockResolvedValue(undefined),
          })
          const documents = await tx.boardDynamicDocumentSettings.findMany({
            where: { congregationId: congregation.id },
            orderBy: { id: 'asc' },
            select: { title: true, visibleFrom: true, visibleUntil: true },
          })
          states = documents.map(document => ({ title: document.title, kind: displayState({ ...document, now }).kind }))
          throw new Rollback()
        },
        { timeout: 120_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }

    expect(states.length).toBeGreaterThan(0)
    expect(states.filter(state => state.kind !== 'shown')).toEqual([])
  }, 180_000)
})
