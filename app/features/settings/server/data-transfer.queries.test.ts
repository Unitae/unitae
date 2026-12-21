import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./data-transfer-queue.server', () => ({
  dataTransferQueue: {
    getJob: vi.fn(),
    getJobs: vi.fn(),
  },
}))

vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

vi.mock('./data-check-queue.server', () => ({
  dataCheckQueue: {
    getJob: vi.fn(),
  },
}))

const { getOwnedDataCheckJob, getOwnedDataTransferJob, listKeptExports } = await import('./data-transfer.queries')
const { dataCheckQueue } = await import('./data-check-queue.server')
const { dataTransferQueue } = await import('./data-transfer-queue.server')

const OWNER_CONGREGATION = 4242
const OTHER_CONGREGATION = 9999
const ACTOR_ID = 7

beforeEach(() => {
  vi.resetAllMocks()
})

describe('getOwnedDataTransferJob', () => {
  it('returns null when the job does not exist', async () => {
    vi.mocked(dataTransferQueue.getJob).mockResolvedValue(undefined)

    await expect(
      getOwnedDataTransferJob('6a1f2c3d-0000-4000-8000-000000000061', OWNER_CONGREGATION, ACTOR_ID, 'export'),
    ).resolves.toBeNull()
  })

  it('returns null when the job belongs to another congregation', async () => {
    vi.mocked(dataTransferQueue.getJob).mockResolvedValue({
      id: '6a1f2c3d-0000-4000-8000-0000000000f1',
      data: { type: 'export', congregationId: OTHER_CONGREGATION, userId: 1, options: {} },
    } as never)

    await expect(
      getOwnedDataTransferJob('6a1f2c3d-0000-4000-8000-0000000000f1', OWNER_CONGREGATION, ACTOR_ID, 'export'),
    ).resolves.toBeNull()
  })

  it('returns null when the job type does not match the requested type', async () => {
    vi.mocked(dataTransferQueue.getJob).mockResolvedValue({
      id: '6a1f2c3d-0000-4000-8000-000000000092',
      data: { type: 'import', congregationId: OWNER_CONGREGATION, userId: 1, storageKey: 'k' },
    } as never)

    await expect(
      getOwnedDataTransferJob('6a1f2c3d-0000-4000-8000-000000000092', OWNER_CONGREGATION, ACTOR_ID, 'export'),
    ).resolves.toBeNull()
  })

  it('returns the job when an owned export job matches the export type', async () => {
    const job = {
      id: '6a1f2c3d-0000-4000-8000-000000000071',
      data: { type: 'export', congregationId: OWNER_CONGREGATION, userId: 1, options: {} },
    }
    vi.mocked(dataTransferQueue.getJob).mockResolvedValue(job as never)

    await expect(
      getOwnedDataTransferJob('6a1f2c3d-0000-4000-8000-000000000071', OWNER_CONGREGATION, ACTOR_ID, 'export'),
    ).resolves.toBe(job)
  })

  it('returns the job when an owned import job matches the import type', async () => {
    const job = {
      id: '6a1f2c3d-0000-4000-8000-000000000072',
      data: { type: 'import', congregationId: OWNER_CONGREGATION, userId: 1, storageKey: 'k' },
    }
    vi.mocked(dataTransferQueue.getJob).mockResolvedValue(job as never)

    await expect(
      getOwnedDataTransferJob('6a1f2c3d-0000-4000-8000-000000000072', OWNER_CONGREGATION, ACTOR_ID, 'import'),
    ).resolves.toBe(job)
  })
})

describe('getOwnedDataCheckJob', () => {
  it('returns the check only for the account that uploaded it, in its congregation', async () => {
    const job = {
      id: '6a1f2c3d-0000-4000-8000-0000000000c1',
      data: { congregationId: OWNER_CONGREGATION, userId: ACTOR_ID, storageKey: 'k' },
    }
    vi.mocked(dataCheckQueue.getJob).mockResolvedValue(job as never)

    await expect(
      getOwnedDataCheckJob('6a1f2c3d-0000-4000-8000-0000000000c1', OWNER_CONGREGATION, ACTOR_ID),
    ).resolves.toBe(job)
  })

  it('returns null for another account of the same congregation', async () => {
    vi.mocked(dataCheckQueue.getJob).mockResolvedValue({
      id: '6a1f2c3d-0000-4000-8000-0000000000c1',
      data: { congregationId: OWNER_CONGREGATION, userId: 99, storageKey: 'k' },
    } as never)

    await expect(
      getOwnedDataCheckJob('6a1f2c3d-0000-4000-8000-0000000000c1', OWNER_CONGREGATION, ACTOR_ID),
    ).resolves.toBeNull()
  })

  it('returns null for a check of another congregation', async () => {
    vi.mocked(dataCheckQueue.getJob).mockResolvedValue({
      id: '6a1f2c3d-0000-4000-8000-0000000000c1',
      data: { congregationId: OTHER_CONGREGATION, userId: ACTOR_ID, storageKey: 'k' },
    } as never)

    await expect(
      getOwnedDataCheckJob('6a1f2c3d-0000-4000-8000-0000000000c1', OWNER_CONGREGATION, ACTOR_ID),
    ).resolves.toBeNull()
  })

  it('returns null when the check does not exist', async () => {
    vi.mocked(dataCheckQueue.getJob).mockResolvedValue(undefined)

    await expect(getOwnedDataCheckJob('missing', OWNER_CONGREGATION, ACTOR_ID)).resolves.toBeNull()
  })
})

describe('listKeptExports', () => {
  it('lists the congregation’s exports still kept, the newest first', async () => {
    const now = Date.parse('2026-12-21T12:00:00Z')
    const daysAgo = (days: number) => now - days * 24 * 60 * 60 * 1000
    const job = (id: string, finishedOn: number, data: object = {}) => ({
      id,
      finishedOn,
      data: { type: 'export', congregationId: OWNER_CONGREGATION, ...data },
    })
    vi.mocked(dataTransferQueue.getJobs).mockResolvedValue([
      job('older', daysAgo(29)),
      job('expired', daysAgo(31)),
      job('newest', daysAgo(1)),
      job('import', daysAgo(1), { type: 'import' }),
      job('foreign', daysAgo(1), { congregationId: OTHER_CONGREGATION }),
    ] as never)

    const exports = await listKeptExports(OWNER_CONGREGATION, now)

    expect(exports.map(archive => archive.id)).toEqual(['newest', 'older'])
  })
})
