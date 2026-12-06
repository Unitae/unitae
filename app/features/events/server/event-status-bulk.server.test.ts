import { beforeEach, describe, expect, it, vi } from 'vitest'

// The bulk routes act as « Tout publier » / « Tout retirer » on each selected event (D43), each in its own
// transaction; how each event's schedules publish is publishEvent's own integration test. Here: the buckets the page
// reports, the notices fired after each event's transaction, and a failing event never stopping the loop.

const state = vi.hoisted(() => ({
  publish: new Map<number, unknown>(),
  unpublish: new Map<number, unknown>(),
  /** What each event was asked to publish or withdraw, as the services were given it. */
  announced: new Map<number, unknown>(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  withScope: vi.fn(async (_congregationId: number, fn: (tx: unknown) => unknown) => fn({})),
}))

vi.mock('./event-publishing.server', () => ({
  publishEvent: (_db: unknown, _can: unknown, _user: number, eventId: number, _cid: number, announced: unknown) => {
    state.announced.set(eventId, announced)
    const outcome = state.publish.get(eventId)
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome ?? null)
  },
  unpublishEvent: (_db: unknown, _can: unknown, _user: number, eventId: number, _cid: number, announced: unknown) => {
    state.announced.set(eventId, announced)
    const outcome = state.unpublish.get(eventId)
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome ?? null)
  },
}))

vi.mock('./event-status.server', () => ({ fireReleaseNotifications: vi.fn() }))

const { bulkReleaseEvents, bulkUnreleaseEvents } = await import('./event-status-bulk.server')
const { fireReleaseNotifications } = await import('./event-status.server')

const nctx = { locale: 'fr', timezone: 'Europe/Paris' }
const can = () => true
const event = (id: number) => ({ id, name: 'Réunion', startDate: new Date(2027, 2, 3), templateId: 7 })
const published = (id: number, extra: Record<string, unknown> = {}) => ({
  event: event(id),
  changed: true,
  published: [{ id: id * 10, eventId: id, kind: 'duty' }],
  blocked: [],
  skipped: 0,
  notifyTargets: [{ entityType: 'Item', entityId: 1, assignmentName: 'Sono', memberId: 5, role: 'servant' }],
  ...extra,
})

beforeEach(() => {
  state.publish.clear()
  state.unpublish.clear()
  state.announced.clear()
  vi.mocked(fireReleaseNotifications).mockClear()
})

describe('bulkReleaseEvents', () => {
  it('sorts each event into what the page reports, and counts the schedules left to someone else', async () => {
    state.publish.set(1, published(1))
    state.publish.set(2, published(2, { skipped: 1 }))
    state.publish.set(3, { refused: true })
    state.publish.set(
      4,
      published(4, { changed: false, published: [], blocked: [{ reason: 'conflicts', error: 'x' }] }),
    )
    state.publish.set(5, published(5, { changed: false, published: [], blocked: [{ reason: 'awaiting', error: 'y' }] }))
    state.publish.set(7, new Error('boom'))
    // Its duties published, its programme held back by a conflict; another's programme still to give.
    state.publish.set(8, published(8, { blocked: [{ reason: 'conflicts', error: 'x' }] }))
    state.publish.set(9, published(9, { blocked: [{ reason: 'awaiting', error: 'y' }] }))
    // Its programme published, its duties empty; another holding nothing but an empty schedule, never a conflict.
    state.publish.set(10, published(10, { blocked: [{ reason: 'empty', error: 'z' }] }))
    state.publish.set(11, published(11, { changed: false, published: [], blocked: [{ reason: 'empty', error: 'z' }] }))

    // An event holding no schedule has nothing to publish: it is in no bucket and no count (author rule, 2026-12-06).
    state.publish.set(12, { holdsNoSchedule: true })

    const result = await bulkReleaseEvents([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], can, 9, 1, nctx)

    expect(result).toEqual({
      released: [1, 2, 8, 9, 10],
      blocked: [{ id: 4, error: 'x' }],
      awaiting: [5, 9],
      refused: [3],
      notFound: [6],
      failed: [{ id: 7, error: 'boom' }],
      heldSchedules: 1,
      conflictedSchedules: 1,
      emptySchedules: 2,
      publishedSchedules: 5,
    })
  })

  // The list's toast speaks of what it published: schedules.
  it('counts the schedules published', async () => {
    state.publish.set(1, published(1, { published: [{ id: 10 }, { id: 11 }] }))
    state.publish.set(2, published(2, { published: [] }))
    state.publish.set(3, published(3, { changed: false, published: [] }))

    expect(await bulkReleaseEvents([1, 2, 3], can, 9, 1, nctx)).toMatchObject({
      released: [1, 2, 3],
      publishedSchedules: 2,
    })
  })

  it('leaves an event holding no schedule out of the result and of every count (author rule, 2026-12-06)', async () => {
    state.publish.set(1, { holdsNoSchedule: true })

    expect(await bulkReleaseEvents([1], can, 9, 1, nctx)).toEqual({
      released: [],
      blocked: [],
      awaiting: [],
      refused: [],
      notFound: [],
      failed: [],
      heldSchedules: 0,
      conflictedSchedules: 0,
      emptySchedules: 0,
      publishedSchedules: 0,
    })
    expect(fireReleaseNotifications).not.toHaveBeenCalled()
  })

  it('counts an event published already, nothing left to publish, as published', async () => {
    state.publish.set(1, published(1, { changed: false, published: [], notifyTargets: [] }))
    expect((await bulkReleaseEvents([1], can, 9, 1, nctx)).released).toEqual([1])
  })

  it('fires each published event’s notices after its own transaction', async () => {
    state.publish.set(1, published(1))
    state.publish.set(3, { refused: true })

    await bulkReleaseEvents([1, 3], can, 9, 1, nctx)

    expect(vi.mocked(fireReleaseNotifications).mock.calls).toEqual([[event(1), published(1).notifyTargets, 1, 9, nctx]])
  })
})

describe('bulkUnreleaseEvents', () => {
  it('sorts each event into what the page reports, and counts the schedules left published', async () => {
    state.unpublish.set(1, { changed: true, withdrawn: [{ id: 10 }], skipped: 0 })
    state.unpublish.set(2, { changed: true, withdrawn: [{ id: 20 }], skipped: 1 })
    state.unpublish.set(3, { refused: true })
    state.unpublish.set(5, new Error('boom'))

    expect(await bulkUnreleaseEvents([1, 2, 3, 4, 5], can, 9, 1)).toEqual({
      unreleased: [1, 2],
      refused: [3],
      notFound: [4],
      failed: [{ id: 5, error: 'boom' }],
      heldSchedules: 1,
      withdrawnSchedules: 2,
    })
  })

  it('leaves an event holding no schedule out of the result and of every count (author rule, 2026-12-06)', async () => {
    state.unpublish.set(1, { holdsNoSchedule: true })

    expect(await bulkUnreleaseEvents([1], can, 9, 1)).toEqual({
      unreleased: [],
      refused: [],
      notFound: [],
      failed: [],
      heldSchedules: 0,
      withdrawnSchedules: 0,
    })
  })

  it('counts the schedules withdrawn, and the events withdrawn as a whole', async () => {
    state.unpublish.set(1, { changed: true, withdrawn: [{ id: 10 }, { id: 11 }], skipped: 0 })
    state.unpublish.set(2, { changed: true, withdrawn: [], skipped: 0 })
    state.unpublish.set(3, { changed: false, withdrawn: [], skipped: 0 })

    expect(await bulkUnreleaseEvents([1, 2, 3], can, 9, 1)).toMatchObject({ withdrawnSchedules: 2 })
  })
})

// The list's confirmation (D42): each event is asked for what was announced of it, and nothing else.
describe('what the bulk routes were announced', () => {
  const announced = { scheduleIds: new Set([10, 11]) }

  it('asks each event to publish only what was announced, or everything without an announcement', async () => {
    await bulkReleaseEvents([1, 2], can, 9, 1, nctx, announced)
    expect(state.announced.get(1)).toEqual({ schedules: new Set([10, 11]) })
    expect(state.announced.get(2)).toEqual({ schedules: new Set([10, 11]) })

    await bulkReleaseEvents([3], can, 9, 1, nctx)
    expect(state.announced.get(3)).toBeUndefined()
  })

  it('asks each event to withdraw only what was announced', async () => {
    await bulkUnreleaseEvents([1, 2], can, 9, 1, announced)
    expect(state.announced.get(1)).toEqual({ schedules: new Set([10, 11]) })
    expect(state.announced.get(2)).toEqual({ schedules: new Set([10, 11]) })
  })
})
