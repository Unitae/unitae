import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { displayState } from '~/features/display-board/model/display-state'
import type { ThumbnailJobData } from '../../features/display-board/server/thumbnail-queue.server'
import { seedDemoCongregation } from './seed-demo'

// What a visitor finds on the demo's board, and what the seed hands to the thumbnail worker. The seed runs once for
// the whole file, in a congregation of its own, rolled back: every check reads that one seed.

const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

interface SeededBoard {
  documents: { id: number; uri: string | null; thumbnailUri: string | null }[]
  thumbnailJobs: ThumbnailJobData[]
  dynamicStates: { title: string; kind: string }[]
  congregationId: number
}

const NOW = new Date('2026-12-08T09:00:00Z')

let seeded: SeededBoard | undefined

beforeAll(async () => {
  let board: SeededBoard | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `board-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregation = await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })
        // Every second hand-off fails, as a seed run without Redis or a worker would; the calls are recorded either way.
        const enqueueThumbnail = vi.fn((_job: ThumbnailJobData): Promise<void> => {
          const handOff = enqueueThumbnail.mock.calls.length
          return handOff % 2 === 0 ? Promise.reject(new Error('Redis unavailable')) : Promise.resolve()
        })
        await seedDemoCongregation(tx as unknown as PrismaClient, congregation, { now: NOW, enqueueThumbnail })

        const documents = await tx.boardDocument.findMany({
          where: { congregationId: congregation.id },
          orderBy: { id: 'asc' },
          select: { id: true, uri: true, thumbnailUri: true },
        })
        const dynamic = await tx.boardDynamicDocumentSettings.findMany({
          where: { congregationId: congregation.id },
          orderBy: { id: 'asc' },
          select: { title: true, visibleFrom: true, visibleUntil: true },
        })
        board = {
          documents,
          thumbnailJobs: enqueueThumbnail.mock.calls.map(([job]) => job),
          dynamicStates: dynamic.map(document => ({
            title: document.title,
            kind: displayState({ ...document, now: NOW }).kind,
          })),
          congregationId: congregation.id,
        }
        throw new Rollback()
      },
      { timeout: 150_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  seeded = board
}, 180_000)

afterAll(async () => {
  await testDb.$disconnect()
})

function board(): SeededBoard {
  if (!seeded) throw new Error('the demo seed did not run')
  return seeded
}

describe('seedDemoCongregation board', () => {
  it('hands every board PDF to the thumbnail job, with no thumbnail written yet', () => {
    const { documents, thumbnailJobs, congregationId } = board()

    expect(documents.length).toBeGreaterThan(0)
    expect(documents.every(document => document.thumbnailUri === null)).toBe(true)
    expect(thumbnailJobs).toEqual(
      documents.map(document => ({
        congregationId,
        documentId: document.id,
        pdfStorageKey: document.uri,
      })),
    )
  })

  it('still seeds the congregation when some jobs cannot be queued (a seed run without Redis or a worker)', () => {
    const { documents, thumbnailJobs } = board()

    // The failing hand-offs are the even ones: the others went through, and the board still has every document.
    expect(thumbnailJobs.length).toBeGreaterThan(1)
    expect(documents.length).toBe(thumbnailJobs.length)
  })

  it('shows every dynamic document on the board from the day the demo is built', () => {
    const { dynamicStates } = board()

    expect(dynamicStates.length).toBeGreaterThan(0)
    expect(dynamicStates.filter(state => state.kind !== 'shown')).toEqual([])
  })
})
