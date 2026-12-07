import { beforeEach, describe, expect, it, vi } from 'vitest'

// The state of an archive's check as the page and the confirmation read it. The check queue is replaced by an
// in-memory list of jobs, each with the state and the snapshot fields the worker would have left.

const { jobs, warnings } = vi.hoisted(() => ({
  jobs: new Map<string, Record<string, unknown>>(),
  warnings: [] as string[],
}))

vi.mock('./data-check-queue.server', () => ({
  dataCheckQueue: {
    getJob: vi.fn(async (id: string) => jobs.get(id)),
  },
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({
    warn: (message: string) => warnings.push(message),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}))

const { readArchiveCheck } = await import('./archive-check.server')

const CONGREGATION = 4242
const UPLOADER = 7
const KEY = `${CONGREGATION}/imports/6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f.unitae`
const OTHER_KEY = `${CONGREGATION}/imports/0b9e8d7c-6a5b-4c3d-8e2f-1a0b9c8d7e6f.unitae`
const SUMMARY = { entityCounts: { members: 3 }, conflicts: [], warnings: [] }
const OWNER = { congregationId: CONGREGATION, userId: UPLOADER }

/** A check job as the queue returns it: `state` is what `getState()` says now, the rest is the snapshot. */
function checkJob(
  overrides: Partial<{
    id: string
    state: string
    returnvalue: unknown
    failedReason: string | null
    timestamp: number
  }> = {},
) {
  return {
    id: 'check-1',
    data: { congregationId: CONGREGATION, userId: UPLOADER, storageKey: KEY, locale: 'fr' },
    returnvalue: null,
    failedReason: null,
    getState: async () => overrides.state ?? 'completed',
    ...overrides,
  }
}

const MINUTE = 60 * 1000
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0)

beforeEach(() => {
  jobs.clear()
  warnings.length = 0
})

describe('readArchiveCheck', () => {
  it('reports a completed check with its summary, for the caller who uploaded it', async () => {
    jobs.set('check-1', checkJob({ state: 'completed', returnvalue: SUMMARY }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({
      state: 'ready',
      checkId: 'check-1',
      summary: SUMMARY,
    })
  })

  it('treats a completed check without a result as still checking, the worker not having written it yet', async () => {
    jobs.set('check-1', checkJob({ state: 'completed', returnvalue: null }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'checking' })
  })

  it('reports a check still waiting or running as checking', async () => {
    jobs.set('check-1', checkJob({ state: 'active' }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'checking' })
    jobs.set('check-1', checkJob({ state: 'waiting' }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'checking' })
  })

  it('reports a check that failed on the archive itself as refused', async () => {
    jobs.set(
      'check-1',
      checkJob({ state: 'failed', failedReason: 'Invalid archive: compression ratio above the limit (data/x.ndjson)' }),
    )
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'refused' })
  })

  it('reports a check that failed for another reason as failed', async () => {
    jobs.set('check-1', checkJob({ state: 'failed', failedReason: 'connect ECONNREFUSED 10.0.0.4:6379' }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'failed' })
  })

  it('keeps checking when the failure is newer than the snapshot that carries no reason yet', async () => {
    jobs.set('check-1', checkJob({ state: 'failed', failedReason: null }))
    await expect(readArchiveCheck('check-1', OWNER, KEY)).resolves.toEqual({ state: 'checking' })
  })

  it('reports an unknown check id as expired', async () => {
    await expect(readArchiveCheck('no-such-check', OWNER, KEY)).resolves.toEqual({ state: 'expired' })
  })

  it('reports no check id as expired', async () => {
    await expect(readArchiveCheck(null, OWNER, KEY)).resolves.toEqual({ state: 'expired' })
  })

  it('reports a check made for another archive as expired', async () => {
    jobs.set('check-1', checkJob({ state: 'completed', returnvalue: SUMMARY }))
    await expect(readArchiveCheck('check-1', OWNER, OTHER_KEY)).resolves.toEqual({ state: 'expired' })
  })

  it('reports another congregation’s check as expired', async () => {
    jobs.set('check-1', checkJob({ state: 'completed', returnvalue: SUMMARY }))
    await expect(readArchiveCheck('check-1', { congregationId: 9999, userId: UPLOADER }, KEY)).resolves.toEqual({
      state: 'expired',
    })
  })

  it('reports another account’s check in the same congregation as expired', async () => {
    jobs.set('check-1', checkJob({ state: 'completed', returnvalue: SUMMARY }))
    await expect(readArchiveCheck('check-1', { congregationId: CONGREGATION, userId: 8 }, KEY)).resolves.toEqual({
      state: 'expired',
    })
  })

  it('reports a check still waiting after ten minutes since it was queued as not started', async () => {
    jobs.set('check-1', checkJob({ state: 'waiting', timestamp: NOW - 11 * MINUTE }))
    await expect(readArchiveCheck('check-1', OWNER, KEY, NOW)).resolves.toEqual({ state: 'not-started' })
  })

  it('keeps waiting for a check queued less than ten minutes ago', async () => {
    jobs.set('check-1', checkJob({ state: 'waiting', timestamp: NOW - 9 * MINUTE }))
    await expect(readArchiveCheck('check-1', OWNER, KEY, NOW)).resolves.toEqual({ state: 'checking' })
  })

  it('keeps checking a check that has started, however long it runs', async () => {
    jobs.set('check-1', checkJob({ state: 'active', timestamp: NOW - 60 * MINUTE }))
    await expect(readArchiveCheck('check-1', OWNER, KEY, NOW)).resolves.toEqual({ state: 'checking' })
  })

  it('logs a warning once for a check that never started, however often it is read', async () => {
    jobs.set('check-stuck', checkJob({ id: 'check-stuck', state: 'waiting', timestamp: NOW - 30 * MINUTE }))
    await readArchiveCheck('check-stuck', OWNER, KEY, NOW)
    await readArchiveCheck('check-stuck', OWNER, KEY, NOW)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('check-stuck')
  })
})
