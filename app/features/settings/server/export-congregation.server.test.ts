import { beforeEach, describe, expect, it, vi } from 'vitest'

// The export reads in short scoped transactions and downloads the board files outside any of them: a 5 s transaction
// cannot hold a whole congregation's files. The database is faked; what is checked is when each read and download runs.

const state = vi.hoisted(() => ({ open: 0, opened: 0, maxOpen: 0, downloads: 0, downloadsWhileOpen: 0 }))

vi.mock('~/shared/infra/db.server', () => {
  const rows: Record<string, Record<string, unknown>> = {
    boardDocument: { findMany: [{ uri: '7/board/a.pdf', thumbnailUri: '7/board/a.thumb.png' }] },
  }
  const answer = (name: string, method: string) => {
    if (method in (rows[name] ?? {})) return rows[name][method]
    if (method.endsWith('OrThrow')) return {}
    if (method.startsWith('findMany')) return []
    return null
  }
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => () => Promise.resolve(answer(name, method)),
      },
    )
  const db = new Proxy({}, { get: (_target, name: string) => model(name) })
  return {
    unscopedDb: {},
    withScope: async (_congregationId: number, fn: (tx: unknown) => Promise<unknown>) => {
      state.open++
      state.opened++
      state.maxOpen = Math.max(state.maxOpen, state.open)
      try {
        return await fn(db)
      } finally {
        state.open--
      }
    },
  }
})

vi.mock('~/shared/infra/file-storage.server', () => ({
  buildStorageKey: (congregationId: number, folder: string, name: string) => `${congregationId}/${folder}/${name}`,
  getFileBuffer: vi.fn(() => {
    state.downloads++
    if (state.open > 0) state.downloadsWhileOpen++
    return Promise.resolve(Buffer.from('%PDF'))
  }),
  uploadFile: vi.fn(async () => undefined),
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  audit: vi.fn(),
}))

import { runExport } from './export-congregation.server'

function job(includeFiles: boolean) {
  return {
    id: 'job-1',
    data: {
      type: 'export',
      congregationId: 7,
      userId: 3,
      options: { includeFiles, includeAuditLogs: false },
    },
    updateProgress: vi.fn(async () => undefined),
  } as unknown as Parameters<typeof runExport>[0]
}

describe('runExport', () => {
  beforeEach(() => {
    state.open = 0
    state.opened = 0
    state.maxOpen = 0
    state.downloads = 0
    state.downloadsWhileOpen = 0
  })

  it('downloads board files outside any scoped transaction', async () => {
    await runExport(job(true))

    expect(state.downloads).toBe(2)
    expect(state.downloadsWhileOpen).toBe(0)
  })

  it('reads each export step in its own short transaction, never two at once', async () => {
    await runExport(job(true))

    expect(state.opened).toBeGreaterThan(1)
    expect(state.maxOpen).toBe(1)
  })
})
