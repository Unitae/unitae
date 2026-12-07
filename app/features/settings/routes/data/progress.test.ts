import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The page's poll answers with the id, state and progress of the jobs the page follows, to a caller whose rights
// the page itself would show them. An unreadable queue is an answer ("unavailable"), never an error for the page.

const { transfers, checks, queue, warnings } = vi.hoisted(() => ({
  transfers: new Map<string, Record<string, unknown>>(),
  checks: new Map<string, Record<string, unknown>>(),
  queue: { failing: false, hanging: false },
  warnings: [] as string[],
}))

vi.mock('~/features/settings/server/data-transfer-queue.server', () => ({
  dataTransferQueue: {
    getJob: vi.fn(async (id: string) => {
      if (queue.failing) throw new Error('connect ECONNREFUSED')
      if (queue.hanging) return new Promise(() => undefined)
      return transfers.get(id)
    }),
  },
}))
vi.mock('~/features/settings/server/data-check-queue.server', () => ({
  dataCheckQueue: {
    getJob: vi.fn(async (id: string) => checks.get(id)),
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

const { Permission } = await import('~/shared/types/permission')
const { routeContext } = await import('~/tests/helpers/route-action')
const { loader } = await import('./progress')
const { FOLLOW_READ_TIMEOUT_MS } = await import('./progress')

const ARCHIVE = '6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f'
const KEY = `1/imports/${ARCHIVE}.unitae`
const EXPORT = '6a1f2c3d-0000-4000-8000-0000000000e1'
const OTHER_CONGREGATION_EXPORT = '6a1f2c3d-0000-4000-8000-0000000000e2'
const CHECK = '6a1f2c3d-0000-4000-8000-0000000000c1'
const IMPORT = '6a1f2c3d-0000-4000-8000-0000000000a1'

function poll(query: string, permissions: (typeof Permission)[keyof typeof Permission][]) {
  return loader({
    request: new Request(`https://unitae.example.test/settings/data/progress${query}`),
    params: {},
    context: routeContext(permissions),
  } as never)
}

const ADMIN = [Permission.CanImportCongregationData, Permission.CanDoAnything]

beforeEach(() => {
  transfers.clear()
  checks.clear()
  warnings.length = 0
  queue.failing = false
  queue.hanging = false
  transfers.set(EXPORT, {
    id: EXPORT,
    data: { type: 'export', congregationId: 1, userId: 7 },
    progress: 55,
    failedReason: 'disk full',
    getState: async () => 'active',
  })
  transfers.set(OTHER_CONGREGATION_EXPORT, {
    id: OTHER_CONGREGATION_EXPORT,
    data: { type: 'export', congregationId: 2, userId: 7 },
    progress: 10,
    failedReason: null,
    getState: async () => 'active',
  })
  checks.set(CHECK, {
    id: CHECK,
    data: { congregationId: 1, userId: 7, storageKey: KEY, locale: 'fr' },
    returnvalue: { entityCounts: { members: 3 }, conflicts: [], warnings: [] },
    failedReason: null,
    getState: async () => 'completed',
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('data progress route', () => {
  it('refuses a caller whose rights the page would not show them', async () => {
    const refused = await poll(`?export=${EXPORT}`, [Permission.CanViewBoard]).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(refused).toBeInstanceOf(Response)
    expect((refused as Response).status).toBe(403)
  })

  it('refuses an importer who is not an admin, as the page does', async () => {
    const refused = await poll(`?importJob=${IMPORT}`, [Permission.CanImportCongregationData]).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect((refused as Response).status).toBe(403)
  })

  it('answers the id, state and progress of the export the caller follows, without failure reasons', async () => {
    const body = await poll(`?export=${EXPORT}`, [Permission.CanExportCongregationData])
    expect(body).toEqual({
      exportJob: { id: EXPORT, state: 'active', progress: 55 },
      importJob: null,
      check: null,
    })
  })

  it('does not answer for another congregation’s export', async () => {
    const body = await poll(`?export=${OTHER_CONGREGATION_EXPORT}`, [Permission.CanExportCongregationData])
    expect(body).toMatchObject({ exportJob: null })
  })

  it('does not hand a malformed id to the queue, and answers it as absent', async () => {
    const body = await poll('?export=completed&importJob=meta', [Permission.CanExportCongregationData, ...ADMIN])
    expect(body).toEqual({ exportJob: null, importJob: null, check: null })
    expect(warnings).toHaveLength(0)
  })

  it('answers the state of an archive check, without its summary', async () => {
    const body = await poll(`?import=${ARCHIVE}&check=${CHECK}`, ADMIN)
    expect(body).toEqual({ exportJob: null, importJob: null, check: { state: 'ready' } })
  })

  it('answers no archive check to an exporter who is not an admin', async () => {
    const body = await poll(`?import=${ARCHIVE}&check=${CHECK}`, [
      Permission.CanExportCongregationData,
      Permission.CanImportCongregationData,
    ])
    expect(body).toEqual({ exportJob: null, importJob: null, check: null })
  })

  it('answers unavailable, and logs it, when the queue cannot be read', async () => {
    queue.failing = true
    const body = await poll(`?export=${EXPORT}`, [Permission.CanExportCongregationData])
    expect(body).toEqual({ unavailable: true })
    expect(warnings).toHaveLength(1)
  })

  it('answers unavailable when a read is not answered in time, rather than hanging the page', async () => {
    vi.useFakeTimers()
    queue.hanging = true
    const answer = poll(`?export=${EXPORT}`, [Permission.CanExportCongregationData])
    await vi.advanceTimersByTimeAsync(FOLLOW_READ_TIMEOUT_MS)
    await expect(answer).resolves.toEqual({ unavailable: true })
  })
})
