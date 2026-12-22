import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushSettledNotifications, groupEvents, type NotificationEventRow, settledRows } from './flush-settled.server'

// An in-memory stand-in for the rows, the transaction and the queue: a failed commit rolls the rows back, and the log
// records the order in which the claim committed and the digests were queued.
const fake = vi.hoisted(() => ({
  rows: new Map<number, { id: number; status: string; processedAt: Date | null }>(),
  log: [] as string[],
  added: [] as string[],
  failCommit: false,
  failAddFor: (_jobId: string): boolean => false,
  /** When each payload expires: none unless a test says so. */
  expiry: new Map<string, Date>(),
}))

vi.mock('./notification-types.server', () => ({
  noticeExpiresAt: (notice: { payload: string }) => fake.expiry.get(notice.payload) ?? null,
}))

function updateStatus(ids: number[], data: { status: string; processedAt: Date | null }) {
  for (const id of ids) {
    const row = fake.rows.get(id)
    if (row) Object.assign(row, data)
  }
  return { count: ids.length }
}

const pendingRows = () => [...fake.rows.values()].filter(row => row.status === 'pending')

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    notificationEvent: {
      updateMany: ({ where, data }: { where: { id: { in: number[] } }; data: never }) =>
        Promise.resolve(updateStatus(where.id.in, data)),
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const before = new Map([...fake.rows].map(([id, row]) => [id, { ...row }]))
      try {
        const result = await work({
          $queryRaw: () => Promise.resolve(pendingRows()),
          notificationEvent: {
            updateMany: ({ where, data }: { where: { id: { in: number[] } }; data: never }) =>
              Promise.resolve(updateStatus(where.id.in, data)),
          },
        })
        if (fake.failCommit) throw new Error('commit failed')
        fake.log.push('commit')
        return result
      } catch (error) {
        fake.rows.clear()
        for (const [id, row] of before) fake.rows.set(id, row)
        throw error
      }
    },
  },
}))

// The queue refuses what BullMQ itself refuses: a job id holding a colon, for one, which a plain fake would take.
vi.mock('~/shared/infra/email-queue.server', async () => {
  const { Job } = await vi.importActual<typeof import('bullmq')>('bullmq')
  const validate = (Job.prototype as unknown as { validateOptions(this: unknown, job: unknown): void }).validateOptions
  return {
    emailQueue: {
      add: async (name: string, data: unknown, options: { jobId: string }) => {
        validate.call({ name, opts: options }, { data: JSON.stringify(data) })
        if (fake.failAddFor(options.jobId)) throw new Error('redis unavailable')
        fake.added.push(options.jobId)
        fake.log.push('enqueue')
        return {}
      },
    },
  }
})

function row(overrides: Partial<NotificationEventRow>): NotificationEventRow {
  return {
    id: 1,
    type: 'board.document.created',
    status: 'pending',
    entityType: 'BoardDocument',
    entityId: 100,
    recipientId: null,
    recipientRole: null,
    actorId: null,
    payload: '{}',
    debounceKey: 'k',
    debounceUntil: null,
    processedAt: null,
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z'),
    congregationId: 1,
    ...overrides,
  }
}

describe('groupEvents', () => {
  it('returns empty map for empty input', () => {
    const result = groupEvents([])
    expect(result.size).toBe(0)
  })

  it('groups a single event into one entry', () => {
    const result = groupEvents([row({ id: 1, recipientId: 10 })])
    expect(result.size).toBe(1)
    const [first] = [...result.values()]
    expect(first).toHaveLength(1)
    expect(first[0].id).toBe(1)
  })

  it('groups events from the same congregation + user + type family together', () => {
    const result = groupEvents([
      row({ id: 1, recipientId: 10, type: 'board.document.created' }),
      row({ id: 2, recipientId: 10, type: 'board.document.updated' }),
    ])
    expect(result.size).toBe(1)
    expect([...result.values()][0]).toHaveLength(2)
  })

  it('separates events from different congregations', () => {
    const result = groupEvents([
      row({ id: 1, congregationId: 1, recipientId: 10 }),
      row({ id: 2, congregationId: 2, recipientId: 10 }),
    ])
    expect(result.size).toBe(2)
  })

  it('separates events for different recipients', () => {
    const result = groupEvents([row({ id: 1, recipientId: 10 }), row({ id: 2, recipientId: 20 })])
    expect(result.size).toBe(2)
  })

  it('separates events with different type families', () => {
    const result = groupEvents([
      row({ id: 1, recipientId: 10, type: 'board.document.created' }),
      row({ id: 2, recipientId: 10, type: 'attribution.created' }),
    ])
    expect(result.size).toBe(2)
  })

  it('extracts type family as the first dot-delimited segment', () => {
    const result = groupEvents([
      row({ id: 1, recipientId: 10, type: 'board.document.created' }),
      row({ id: 2, recipientId: 10, type: 'board.section.deleted' }),
      row({ id: 3, recipientId: 10, type: 'board.document.updated' }),
    ])
    expect(result.size).toBe(1)
    expect([...result.values()][0]).toHaveLength(3)
  })

  it('uses recipientRole when recipientId is null', () => {
    const result = groupEvents([
      row({ id: 1, recipientRole: 'board-validator', type: 'board.document.created' }),
      row({ id: 2, recipientRole: 'board-validator', type: 'board.document.updated' }),
    ])
    expect(result.size).toBe(1)
  })

  it('separates events with different recipient roles', () => {
    const result = groupEvents([
      row({ id: 1, recipientRole: 'board-validator' }),
      row({ id: 2, recipientRole: 'admin' }),
    ])
    expect(result.size).toBe(2)
  })

  it('treats null recipientRole as empty string in the group key', () => {
    const result = groupEvents([row({ id: 1 }), row({ id: 2, type: 'board.document.updated' })])
    expect(result.size).toBe(1)
  })

  it('keeps user-based and role-based recipients in separate groups', () => {
    const result = groupEvents([row({ id: 1, recipientId: 10 }), row({ id: 2, recipientRole: 'board-validator' })])
    expect(result.size).toBe(2)
  })
})

describe('settledRows', () => {
  const page = (from: number, count: number) => Array.from({ length: count }, (_, index) => row({ id: from + index }))

  it('reads on while pages are full, never twice the same', async () => {
    const pages = [page(1, 500), page(501, 500), page(1001, 3)]
    const taken: number[][] = []
    const tx = {
      $queryRaw: (_strings: TemplateStringsArray, ...values: unknown[]) => {
        taken.push(values.find(Array.isArray) as number[])
        return Promise.resolve(pages.shift() ?? [])
      },
    }
    const rows = await settledRows(tx as never, new Date())
    expect(rows).toHaveLength(1003)
    expect(taken.map(ids => ids.length)).toEqual([0, 500, 1000])
  })

  it('stops after its last page, leaving the rest to the next pass', async () => {
    const tx = { $queryRaw: () => Promise.resolve(page(1, 500)) }
    const rows = await settledRows(tx as never, new Date())
    expect(rows).toHaveLength(500 * 20)
  })
})

describe('flushSettledNotifications', () => {
  beforeEach(() => {
    fake.rows.clear()
    fake.log.length = 0
    fake.added.length = 0
    fake.failCommit = false
    fake.failAddFor = () => false
    fake.expiry.clear()
    fake.rows.set(1, row({ id: 1, recipientId: 10 }))
    fake.rows.set(2, row({ id: 2, recipientId: 20 }))
  })

  it('queues the digests only after the claim has committed', async () => {
    await flushSettledNotifications()

    expect(fake.log).toEqual(['commit', 'enqueue', 'enqueue'])
  })

  it('queues nothing and leaves the events pending when the claim does not commit', async () => {
    fake.failCommit = true

    await expect(flushSettledNotifications()).rejects.toThrow('commit failed')

    expect(fake.added).toEqual([])
    expect(pendingRows().map(row => row.id)).toEqual([1, 2])
  })

  it('queues one job for several events of one reader', async () => {
    fake.rows.set(3, row({ id: 3, recipientId: 10 }))

    expect((await flushSettledNotifications()).emailsEnqueued).toBe(2)
    expect(fake.added).toEqual(['notification-digest-1-3', 'notification-digest-2'])
  })

  it('sends a digest once: a failed queue puts its events back, and the next pass queues it under the same job id', async () => {
    fake.failAddFor = jobId => jobId === 'notification-digest-2'

    const first = await flushSettledNotifications()
    expect(first.emailsEnqueued).toBe(1)
    expect(first.digestsRefused).toBe(1)
    expect(pendingRows().map(row => row.id)).toEqual([2])

    fake.failAddFor = () => false
    const second = await flushSettledNotifications()

    expect(second.emailsEnqueued).toBe(1)
    expect(pendingRows()).toEqual([])
    expect(fake.added).toEqual(['notification-digest-1', 'notification-digest-2'])
  })

  describe('a notice that waited past its expiry', () => {
    const REMINDER = 'programme.assignment.reminder'
    const DATED = '{"dated":true}'

    beforeEach(() => {
      fake.rows.set(3, row({ id: 3, recipientId: 10, type: REMINDER, payload: DATED }))
      fake.rows.set(4, row({ id: 4, recipientId: 30, type: REMINDER, payload: DATED }))
    })

    it('is dropped, never queued, while the others leave', async () => {
      fake.expiry.set(DATED, new Date(Date.now() - 60_000))

      const result = await flushSettledNotifications()

      expect(result).toMatchObject({ eventsProcessed: 4, eventsExpired: 2, emailsEnqueued: 2 })
      expect(fake.added).toEqual(['notification-digest-1', 'notification-digest-2'])
      expect(fake.rows.get(3)?.status).toBe('cancelled')
      expect(fake.rows.get(4)?.status).toBe('cancelled')
      expect(fake.rows.get(1)?.status).toBe('sent')
    })

    it('still leaves when it is still true', async () => {
      fake.expiry.set(DATED, new Date(Date.now() + 60_000))

      const result = await flushSettledNotifications()

      expect(result.eventsExpired).toBe(0)
      expect(fake.added).toEqual([
        'notification-digest-1',
        'notification-digest-2',
        'notification-digest-3',
        'notification-digest-4',
      ])
    })

    it('queues nothing when every settled notice has expired', async () => {
      fake.rows.delete(1)
      fake.rows.delete(2)
      fake.expiry.set(DATED, new Date(Date.now() - 60_000))

      expect(await flushSettledNotifications()).toMatchObject({
        eventsProcessed: 2,
        eventsExpired: 2,
        emailsEnqueued: 0,
      })
      expect(fake.added).toEqual([])
      expect(pendingRows()).toEqual([])
    })
  })
})
