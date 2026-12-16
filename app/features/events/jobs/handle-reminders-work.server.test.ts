import type { Job } from 'bullmq'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { congregation: { findMany: vi.fn() } },
  withScope: vi.fn(),
}))
vi.mock('~/features/events/server/assignment-reminders.server', () => ({ remindTomorrowsAssignments: vi.fn() }))

const { unscopedDb, withScope } = await import('~/shared/infra/db.server')
const { remindTomorrowsAssignments } = await import('~/features/events/server/assignment-reminders.server')
const { handleRemindersWork } = await import('./handle-reminders-work.server')

const job = { id: 'j1', data: { triggeredAt: '2026-12-16T17:00:00Z' } } as Job<{ triggeredAt: string }>
const db = {} as never

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(withScope).mockImplementation(((_id: number, fn: (tx: never) => unknown) =>
    Promise.resolve(fn(db))) as never)
  vi.mocked(unscopedDb.congregation.findMany).mockResolvedValue([
    { id: 1, slug: 'lilas', timezone: 'Europe/Paris', locale: 'fr' },
    { id: 2, slug: 'cedres', timezone: 'America/Montreal', locale: 'fr' },
  ] as never)
})

describe('handleRemindersWork', () => {
  it('reminds each active congregation in its own zone, within its own scope', async () => {
    vi.mocked(remindTomorrowsAssignments).mockResolvedValue({ sent: 2, failed: 0 })

    await handleRemindersWork(job)

    expect(vi.mocked(withScope).mock.calls.map(call => call[0])).toEqual([1, 2])
    // A large congregation's evening may hold its transaction for a minute.
    expect(vi.mocked(withScope).mock.calls[0]?.[2]).toEqual({ timeout: 60_000 })
    expect(vi.mocked(remindTomorrowsAssignments).mock.calls.map(call => call[1].timeZone)).toEqual([
      'Europe/Paris',
      'America/Montreal',
    ])
    expect(vi.mocked(unscopedDb.congregation.findMany).mock.calls[0]?.[0]?.where).toEqual({
      active: true,
      suspendedAt: null,
    })
  })

  // One congregation's failure never stops the others, and shows as a failed job.
  it('goes on after a congregation that fails, then fails the job', async () => {
    vi.mocked(remindTomorrowsAssignments)
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({ sent: 1, failed: 0 })

    await expect(handleRemindersWork(job)).rejects.toThrow('1 of 2')

    expect(remindTomorrowsAssignments).toHaveBeenCalledTimes(2)
  })

  // A reminder that could not be written is a failure too, not a line in a log under a job that succeeded.
  it('fails the job when a reminder could not be written', async () => {
    vi.mocked(remindTomorrowsAssignments).mockResolvedValue({ sent: 1, failed: 1 })

    await expect(handleRemindersWork(job)).rejects.toThrow('2 reminders could not be written')
  })
})
