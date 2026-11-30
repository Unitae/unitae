import { describe, expect, it } from 'vitest'

import { EventTemplateKey } from '~/features/events/model/event-template.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { eventKindCounts, findProgrammeEvent } from './programme-event.queries'

// The programme pages open an event by its id from the address: any event of the congregation, never another's.

interface Row {
  id: number
  congregationId: number
  template: { key: string } | null
}

const rows: Row[] = [
  { id: 1, congregationId: 10, template: { key: EventTemplateKey.WeekendMeeting } },
  { id: 3, congregationId: 10, template: null },
  { id: 4, congregationId: 20, template: { key: EventTemplateKey.WeekendMeeting } },
]

type Where = { id: number; congregationId: number }

const kinds = [
  { id: 7, congregationId: 10, attendanceKind: 'midweek' },
  { id: 8, congregationId: 10, attendanceKind: 'none' },
  { id: 9, congregationId: 20, attendanceKind: 'weekend' },
]

const db = {
  eventTemplate: {
    findFirst: async ({ where }: { where: Where }) =>
      kinds.find(kind => kind.id === where.id && kind.congregationId === where.congregationId) ?? null,
  },
  event: {
    findFirst: async ({ where }: { where: Where }) =>
      rows.find(row => row.id === where.id && row.congregationId === where.congregationId) ?? null,
  },
} as unknown as TransactionClient

describe('findProgrammeEvent', () => {
  it('finds a meeting of the congregation', async () => {
    expect((await findProgrammeEvent(db, 1, 10))?.id).toBe(1)
  })

  it('finds an event made without a template', async () => {
    expect((await findProgrammeEvent(db, 3, 10))?.id).toBe(3)
  })

  it('never returns another congregation’s event', async () => {
    expect(await findProgrammeEvent(db, 4, 10)).toBeNull()
  })
})

// Whether an event's kind counts in attendance, when its events last one day (D23).
describe('eventKindCounts', () => {
  it('says a counted kind counts, and an uncounted one does not', async () => {
    expect(await eventKindCounts(db, 7, 10)).toBe(true)
    expect(await eventKindCounts(db, 8, 10)).toBe(false)
  })

  it('counts nothing for an event without a kind, or a kind of another congregation', async () => {
    expect(await eventKindCounts(db, null, 10)).toBe(false)
    expect(await eventKindCounts(db, 9, 10)).toBe(false)
  })
})
