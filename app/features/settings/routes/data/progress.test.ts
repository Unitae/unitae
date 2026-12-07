import { beforeEach, describe, expect, it, vi } from 'vitest'

// The page's poll answers with the state of the jobs the page follows, to a caller with one of its rights only.

const { transfers, checks } = vi.hoisted(() => ({
  transfers: new Map<string, Record<string, unknown>>(),
  checks: new Map<string, Record<string, unknown>>(),
}))

vi.mock('~/features/settings/server/data-transfer-queue.server', () => ({
  dataTransferQueue: { getJob: vi.fn(async (id: string) => transfers.get(id)) },
}))
vi.mock('~/features/settings/server/data-check-queue.server', () => ({
  dataCheckQueue: { getJob: vi.fn(async (id: string) => checks.get(id)) },
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const { Permission } = await import('~/shared/types/permission')
const { routeContext } = await import('~/tests/helpers/route-action')
const { loader } = await import('./progress')

const ARCHIVE = '6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f'
const KEY = `1/imports/${ARCHIVE}.unitae`

function poll(query: string, permissions: (typeof Permission)[keyof typeof Permission][]) {
  return loader({
    request: new Request(`https://unitae.example.test/settings/data/progress${query}`),
    params: {},
    context: routeContext(permissions),
  } as never)
}

beforeEach(() => {
  transfers.clear()
  checks.clear()
  transfers.set('export-1', {
    id: 'export-1',
    data: { type: 'export', congregationId: 1, userId: 7 },
    progress: 55,
    failedReason: null,
    getState: async () => 'active',
  })
  transfers.set('export-other', {
    id: 'export-other',
    data: { type: 'export', congregationId: 2, userId: 7 },
    progress: 10,
    failedReason: null,
    getState: async () => 'active',
  })
  checks.set('check-1', {
    id: 'check-1',
    data: { congregationId: 1, userId: 7, storageKey: KEY, locale: 'fr' },
    returnvalue: { entityCounts: { members: 3 }, conflicts: [], warnings: [] },
    failedReason: null,
    getState: async () => 'completed',
  })
})

describe('data progress route', () => {
  it('refuses a caller with neither the export nor the import right', async () => {
    const refused = await poll('?export=export-1', [Permission.CanViewBoard]).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(refused).toBeInstanceOf(Response)
    expect((refused as Response).status).toBe(403)
    expect(transfers.get('export-1')).toBeDefined()
  })

  it('answers the state and progress of the export the caller follows, and nothing else', async () => {
    const body = await poll('?export=export-1', [Permission.CanExportCongregationData])
    expect(body).toEqual({
      exportJob: { id: 'export-1', state: 'active', progress: 55, failedReason: null },
      importJob: null,
      check: null,
    })
  })

  it('does not answer for another congregation’s export', async () => {
    const body = await poll('?export=export-other', [Permission.CanExportCongregationData])
    expect(body.exportJob).toBeNull()
  })

  it('answers the state of an archive check without its summary', async () => {
    const body = await poll(`?import=${ARCHIVE}&check=check-1`, [
      Permission.CanImportCongregationData,
      Permission.CanDoAnything,
    ])
    expect(body).toEqual({ exportJob: null, importJob: null, check: { state: 'ready' } })
  })

  it('does not answer for an import to a caller who is not an admin', async () => {
    const body = await poll(`?import=${ARCHIVE}&check=check-1`, [Permission.CanImportCongregationData])
    expect(body.check).toBeNull()
  })
})
