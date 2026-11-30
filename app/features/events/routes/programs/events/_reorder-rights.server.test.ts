import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// Who may reorder a schedule's items (user, 2026-11-30): whoever may change that schedule (« Gérer » or its template's
// responsible, faked here), never « Attribuer » alone; a duties reorder naming no schedule asks for every one.

const changeable = vi.hoisted(() => ({ ids: [] as number[] }))
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  changeableScheduleIds: (_db: unknown, _can: unknown, _user: number, ids: number[]) =>
    Promise.resolve(new Set(ids.filter(id => changeable.ids.includes(id)))),
}))

const { mayReorder } = await import('./_reorder-rights.server')

const meeting = (schedules: { id: number; kind: string }[]) =>
  ({ schedule: { findMany: () => Promise.resolve(schedules) } }) as never
const asked = { userId: 7, congregationId: 1 }
const none = () => false

describe('mayReorder', () => {
  const db = meeting([
    { id: 1, kind: 'programme' },
    { id: 2, kind: 'duty' },
    { id: 3, kind: 'duty' },
  ])

  it('asks for the programme, or the duties schedule named', async () => {
    changeable.ids = [1, 2]
    expect(await mayReorder(db, none, asked, 40, 'programme')).toBe(true)
    expect(await mayReorder(db, none, asked, 40, 'duty', 2)).toBe(true)
    expect(await mayReorder(db, none, asked, 40, 'duty', 3)).toBe(false)
  })

  it('asks for every duties schedule when none is named', async () => {
    changeable.ids = [2]
    expect(await mayReorder(db, none, asked, 40, 'duty')).toBe(false)
    changeable.ids = [2, 3]
    expect(await mayReorder(db, none, asked, 40, 'duty')).toBe(true)
  })

  it('refuses a duties schedule that isn’t this meeting’s, even to « Gérer »', async () => {
    changeable.ids = [2, 3, 9]
    expect(await mayReorder(db, () => true, asked, 40, 'duty', 9)).toBe(false)
    expect(await mayReorder(db, () => true, asked, 40, 'programme', 2)).toBe(false)
  })

  it('leaves a meeting holding none of that kind to « Gérer »', async () => {
    changeable.ids = []
    const empty = meeting([])
    expect(await mayReorder(empty, none, asked, 40, 'programme')).toBe(false)
    expect(
      await mayReorder(empty, permission => permission === Permission.CanManagePrograms, asked, 40, 'programme'),
    ).toBe(true)
  })
})
