import { beforeEach, describe, expect, it, vi } from 'vitest'

// The jobs the import and export page follows, read for its caller: a job or an archive check is only ever the
// caller's own (same congregation, same account), and the rights of the page decide which kinds are read at all.
// The queues are replaced by in-memory lists of jobs.

const { transfers, checks } = vi.hoisted(() => ({
  transfers: new Map<string, Record<string, unknown>>(),
  checks: new Map<string, Record<string, unknown>>(),
}))

vi.mock('./data-transfer-queue.server', () => ({
  dataTransferQueue: { getJob: vi.fn(async (id: string) => transfers.get(id)) },
}))
vi.mock('./data-check-queue.server', () => ({
  dataCheckQueue: { getJob: vi.fn(async (id: string) => checks.get(id)) },
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const { dataRightsOf, readFollowedDataState } = await import('./data-page-state.server')
const { Permission } = await import('~/shared/types/permission')

const CONGREGATION = 1
const CALLER = { congregationId: CONGREGATION, userId: 7 }
const ARCHIVE = '6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f'
const KEY = `1/imports/${ARCHIVE}.unitae`
const BOTH = { canExport: true, canImport: true }

function transferJob(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    data: { type: 'export', congregationId: CONGREGATION, userId: CALLER.userId },
    progress: 40,
    failedReason: null,
    getState: async () => 'active',
    ...overrides,
  }
}

function checkJob(overrides: Record<string, unknown> = {}) {
  return {
    id: '6a1f2c3d-0000-4000-8000-0000000000c1',
    data: { congregationId: CONGREGATION, userId: CALLER.userId, storageKey: KEY, locale: 'fr' },
    returnvalue: { entityCounts: {}, conflicts: [], warnings: [] },
    failedReason: null,
    getState: async () => 'completed',
    ...overrides,
  }
}

beforeEach(() => {
  transfers.clear()
  checks.clear()
})

describe('readFollowedDataState', () => {
  it('reports the export the caller started, with its state and progress', async () => {
    transfers.set('6a1f2c3d-0000-4000-8000-0000000000e1', transferJob('6a1f2c3d-0000-4000-8000-0000000000e1'))
    const state = await readFollowedDataState(
      new URLSearchParams('export=6a1f2c3d-0000-4000-8000-0000000000e1'),
      CALLER,
      BOTH,
    )
    expect(state.exportJob).toEqual({
      id: '6a1f2c3d-0000-4000-8000-0000000000e1',
      state: 'active',
      progress: 40,
      failedReason: null,
    })
  })

  it('reads no export of another congregation', async () => {
    transfers.set(
      '6a1f2c3d-0000-4000-8000-0000000000e1',
      transferJob('6a1f2c3d-0000-4000-8000-0000000000e1', { data: { type: 'export', congregationId: 99, userId: 7 } }),
    )
    const state = await readFollowedDataState(
      new URLSearchParams('export=6a1f2c3d-0000-4000-8000-0000000000e1'),
      CALLER,
      BOTH,
    )
    expect(state.exportJob).toBeNull()
  })

  it('reads no export for a caller without the export right, nor an import for one without the import right', async () => {
    transfers.set('6a1f2c3d-0000-4000-8000-0000000000e1', transferJob('6a1f2c3d-0000-4000-8000-0000000000e1'))
    transfers.set(
      '6a1f2c3d-0000-4000-8000-000000000091',
      transferJob('6a1f2c3d-0000-4000-8000-000000000091', { data: { type: 'import', congregationId: 1, userId: 7 } }),
    )
    const state = await readFollowedDataState(
      new URLSearchParams('export=6a1f2c3d-0000-4000-8000-0000000000e1&importJob=6a1f2c3d-0000-4000-8000-000000000091'),
      CALLER,
      {
        canExport: false,
        canImport: false,
      },
    )
    expect(state).toEqual({ exportJob: null, importJob: null, archive: null, check: null })
  })

  it('reads the check of an archive the caller uploaded, as ready once its summary is there', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', checkJob())
    const state = await readFollowedDataState(
      new URLSearchParams({ import: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
      CALLER,
      BOTH,
    )
    expect(state.archive).toBe(ARCHIVE)
    expect(state.check).toMatchObject({ state: 'ready', checkId: '6a1f2c3d-0000-4000-8000-0000000000c1' })
  })

  it('reports a check that is not the caller’s as expired', async () => {
    checks.set(
      '6a1f2c3d-0000-4000-8000-0000000000c1',
      checkJob({ data: { congregationId: CONGREGATION, userId: 99, storageKey: KEY } }),
    )
    const state = await readFollowedDataState(
      new URLSearchParams({ import: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
      CALLER,
      BOTH,
    )
    expect(state.check).toEqual({ state: 'expired' })
  })

  it('reports an archive id the server did not mint as expired, whatever check it names', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', checkJob())
    const state = await readFollowedDataState(
      new URLSearchParams({ import: '../../x', check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
      CALLER,
      BOTH,
    )
    expect(state.check).toEqual({ state: 'expired' })
  })

  it('reads no archive check at all without the import right', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', checkJob())
    const state = await readFollowedDataState(
      new URLSearchParams({ import: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
      CALLER,
      {
        canExport: true,
        canImport: false,
      },
    )
    expect(state).toEqual({ exportJob: null, importJob: null, archive: null, check: null })
  })
})

describe('dataRightsOf', () => {
  it('grants the import to an admin only, whatever else the caller holds', () => {
    expect(dataRightsOf(new Set([Permission.CanImportCongregationData]))).toEqual({
      canExport: false,
      canImport: false,
    })
    expect(dataRightsOf(new Set([Permission.CanImportCongregationData, Permission.CanDoAnything]))).toEqual({
      canExport: false,
      canImport: true,
    })
    expect(dataRightsOf(new Set([Permission.CanExportCongregationData]))).toEqual({ canExport: true, canImport: false })
  })
})
