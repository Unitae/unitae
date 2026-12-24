import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    boardDocument: {
      findMany: vi.fn(),
    },
    inboxNotification: {
      findMany: vi.fn(),
    },
  },
  withScope: vi.fn((_congregationId: number, fn: (tx: unknown) => unknown) => fn({})),
}))

vi.mock('~/features/notifications/server/notify.server', () => ({
  notify: vi.fn(),
}))

vi.mock('~/shared/infra/logger.server', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { notify } from '~/features/notifications/server/notify.server'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import { checkExpiringDocuments } from './expiration-notifications.server'

beforeEach(() => {
  vi.resetAllMocks()
  // Nothing was announced yet unless a test says so.
  vi.mocked(unscopedDb.inboxNotification.findMany).mockResolvedValue([] as never)
  vi.mocked(withScope).mockImplementation((id, fn) => Promise.resolve(fn({} as never, id)))
})

describe('checkExpiringDocuments', () => {
  it('returns zero counts when nothing is expiring', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([])

    const result = await checkExpiringDocuments()

    expect(result).toEqual({ congregationsNotified: 0, documentsFound: 0 })
    expect(notify).not.toHaveBeenCalled()
  })

  it('emits one board.document.expiring notification per congregation with the documents in the payload', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([
      { id: 101, title: 'Reunion publique', congregationId: 7 },
      { id: 102, title: 'Ecole du ministere', congregationId: 7 },
      { id: 201, title: 'Announcement', congregationId: 9 },
    ] as never)

    const result = await checkExpiringDocuments()

    expect(result).toEqual({ congregationsNotified: 2, documentsFound: 3 })
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledWith(expect.anything(), {
      type: 'board.document.expiring',
      entityType: 'Congregation',
      entityId: 7,
      congregationId: 7,
      payload: {
        documents: [
          { id: 101, title: 'Reunion publique' },
          { id: 102, title: 'Ecole du ministere' },
        ],
      },
    })
    expect(notify).toHaveBeenCalledWith(expect.anything(), {
      type: 'board.document.expiring',
      entityType: 'Congregation',
      entityId: 9,
      congregationId: 9,
      payload: {
        documents: [{ id: 201, title: 'Announcement' }],
      },
    })
  })

  it('wraps each notify call in withScope for the congregation', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([
      { id: 101, title: 'Doc', congregationId: 7 },
    ] as never)

    await checkExpiringDocuments()

    expect(withScope).toHaveBeenCalledWith(7, expect.any(Function))
  })

  it('continues processing other congregations when one throws', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([
      { id: 101, title: 'Doc A', congregationId: 7 },
      { id: 201, title: 'Doc B', congregationId: 9 },
    ] as never)
    vi.mocked(notify).mockImplementationOnce(() => Promise.reject(new Error('boom')))

    const result = await checkExpiringDocuments()

    expect(result).toEqual({ congregationsNotified: 1, documentsFound: 2 })
    expect(notify).toHaveBeenCalledTimes(2)
  })

  // The announcement is instant, so nothing records it but the bell: a document already in a validator's bell is not
  // announced again on the next morning's run, and the others are.
  it('does not announce a document already in a validator’s bell', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([
      { id: 101, title: 'Reunion publique', congregationId: 7 },
      { id: 102, title: 'Ecole du ministere', congregationId: 7 },
    ] as never)
    vi.mocked(unscopedDb.inboxNotification.findMany).mockResolvedValue([
      {
        congregationId: 7,
        payloads: [{ documents: [{ id: 101, title: 'Reunion publique' }] }],
      },
    ] as never)

    await checkExpiringDocuments()

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payload: { documents: [{ id: 102, title: 'Ecole du ministere' }] },
      }),
    )
  })

  it('announces nothing again when every expiring document was already in a bell', async () => {
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue([
      { id: 101, title: 'Reunion publique', congregationId: 7 },
    ] as never)
    vi.mocked(unscopedDb.inboxNotification.findMany).mockResolvedValue([
      { congregationId: 7, payloads: [{ documents: [{ id: 101, title: 'Reunion publique' }] }] },
    ] as never)

    const result = await checkExpiringDocuments()

    expect(result).toEqual({ congregationsNotified: 0, documentsFound: 1 })
    expect(notify).not.toHaveBeenCalled()
  })

  // The daily run finds the same document on the next morning too: the first run's notice, as the bell kept it, is what
  // the second run reads, so no second notice goes out. The lookback is three days.
  it('announces a document once across two daily runs, reading the first notice back from the bell', async () => {
    const now = new Date('2026-12-24T06:00:00Z')
    const docs = [{ id: 101, title: 'Reunion publique', congregationId: 7 }]
    vi.mocked(unscopedDb.boardDocument.findMany).mockResolvedValue(docs as never)
    await checkExpiringDocuments(now)
    const firstPayload = vi.mocked(notify).mock.calls[0]?.[1].payload
    expect(firstPayload).toEqual({ documents: [{ id: 101, title: 'Reunion publique' }] })

    vi.mocked(notify).mockClear()
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000)
    vi.mocked(unscopedDb.inboxNotification.findMany).mockResolvedValue([
      { congregationId: 7, payloads: [firstPayload] },
    ] as never)
    const second = await checkExpiringDocuments(tomorrow)

    expect(second).toEqual({ congregationsNotified: 0, documentsFound: 1 })
    expect(notify).not.toHaveBeenCalled()
    expect(unscopedDb.inboxNotification.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: 'board.document.expiring',
          createdAt: { gte: new Date(tomorrow.getTime() - 3 * 24 * 60 * 60 * 1000) },
        }),
      }),
    )
  })
})
