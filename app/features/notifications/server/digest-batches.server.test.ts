import { describe, expect, it, vi } from 'vitest'

vi.mock('./render-notification-email.server', () => ({
  batchKeyOf: (type: string, payload: string) => (type === 'alone' ? null : payload),
}))

const { batchesOf } = await import('./digest-batches.server')

const event = (type: string, payload: string) => ({ type, entityType: 'Item', entityId: 1, payload })

describe('batchesOf', () => {
  it('keeps together those of one type and key, in the order of the first of each', () => {
    const batches = batchesOf({
      recipientId: 7,
      events: [event('a', 'x'), event('alone', 'x'), event('b', 'x'), event('a', 'x'), event('alone', 'x')],
      notificationEventIds: [1, 2, 3, 4, 5],
    })
    expect(batches.map(batch => [batch.events.map(each => each.type), batch.ids])).toEqual([
      [
        ['a', 'a'],
        [1, 4],
      ],
      [['alone'], [2]],
      [['b'], [3]],
      [['alone'], [5]],
    ])
  })

  it('keeps a role’s apart: each has its own recipients', () => {
    const batches = batchesOf({
      recipientId: 0,
      events: [event('a', 'x'), event('a', 'x')],
      notificationEventIds: [1, 2],
    })
    expect(batches).toHaveLength(2)
  })
})
