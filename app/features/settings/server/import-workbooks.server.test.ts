import { beforeEach, describe, expect, it, vi } from 'vitest'

const readNdjsonFile = vi.fn()
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (...args: unknown[]) => readNdjsonFile(...args) }))

const warn = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn(), error: vi.fn() }) }))

const { importWorkbooks } = await import('./import-workbooks.server')
const { EntityIdMap } = await import('./data-transfer.type')

// Invented themes only.
const part = { number: 1, section: 'treasures', title: 'Sujet imaginaire', minutes: 10, kind: 'talk' }

function record(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    issue: '2031-09',
    language: 'fr',
    weeks: [{ start: '2031-09-01', reading: 'LIVRE IMAGINAIRE 1-2', parts: [part] }],
    uploadedById: 5,
    createdAt: '2031-08-20T10:00:00.000Z',
    updatedAt: '2031-08-21T10:00:00.000Z',
    ...overrides,
  }
}

function makeDb() {
  return {
    workbook: {
      upsert: vi.fn().mockImplementation(() => Promise.resolve({ id: 900 })),
    },
  }
}

function archive(rows: unknown[]) {
  readNdjsonFile.mockImplementation((_zip: unknown, name: unknown) => Promise.resolve(name === 'workbooks' ? rows : []))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('importWorkbooks', () => {
  it('keeps each issue under the target congregation, its uploader remapped to the imported account', async () => {
    archive([record(3)])
    const db = makeDb()
    const idMap = new EntityIdMap()
    idMap.set('user-accounts', 5, 71)

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect(db.workbook.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { congregationId_issue: { congregationId: 42, issue: '2031-09' } },
        create: expect.objectContaining({ congregationId: 42, issue: '2031-09', language: 'fr', uploadedById: 71 }),
      }),
    )
    expect(idMap.getOptional('workbooks', 3)).toBe(900)
  })

  it('keeps the uploader empty when the archive has no account for it', async () => {
    archive([record(3, { uploadedById: 99 })])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.workbook.upsert.mock.calls[0]?.[0].create.uploadedById).toBeNull()
  })

  it('keeps the date of its last save, which decides the newest issue of a week', async () => {
    archive([record(3)])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.workbook.upsert.mock.calls[0]?.[0].create.updatedAt).toEqual(new Date('2031-08-21T10:00:00.000Z'))
  })

  it('leaves out a row the schema refuses, naming it in one log line, and goes on', async () => {
    archive([
      record(3, { weeks: [{ start: '2031-09-02', reading: 'X', parts: [part] }] }),
      record(4, { issue: '2031-11' }),
    ])
    const db = makeDb()
    const idMap = new EntityIdMap()

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect(db.workbook.upsert).toHaveBeenCalledTimes(1)
    expect(idMap.getOptional('workbooks', 3)).toBeNull()
    expect(idMap.getOptional('workbooks', 4)).toBe(900)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('keeps the weeks it could not read (2.47), and an archive of 2.46 or older has none', async () => {
    archive([record(3, { unreadWeeks: ['2031-09-08'] }), record(4, { issue: '2031-11' })])
    const db = makeDb()

    await importWorkbooks({} as never, db as never, new EntityIdMap(), 42)

    expect(db.workbook.upsert.mock.calls[0]?.[0].create.unreadWeeks).toEqual(['2031-09-08'])
    expect(db.workbook.upsert.mock.calls[1]?.[0].create.unreadWeeks).toEqual([])
  })

  it('leaves out a row whose date does not read, rather than saving an invalid date', async () => {
    archive([record(3, { updatedAt: 'pas une date' }), record(4, { issue: '2031-11' })])
    const db = makeDb()
    const idMap = new EntityIdMap()

    await importWorkbooks({} as never, db as never, idMap, 42)

    expect(db.workbook.upsert).toHaveBeenCalledTimes(1)
    expect(idMap.getOptional('workbooks', 3)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
