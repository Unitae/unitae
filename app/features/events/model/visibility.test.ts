import { describe, expect, it } from 'vitest'
import { ScheduleStatus } from './schedule.type'
import { eventShowsSchedules } from './visibility'

const published = { status: ScheduleStatus.Published }
const draft = { status: ScheduleStatus.Draft }

describe('eventShowsSchedules (D46, D64, author rule 2026-12-06)', () => {
  it('shows an event through any of its published schedules', () => {
    expect(eventShowsSchedules({ schedules: [draft, published] })).toBe(true)
  })

  it('hides an event whose schedules are all drafts', () => {
    expect(eventShowsSchedules({ schedules: [draft, draft] })).toBe(false)
  })

  it('hides an event holding no schedule at all: a schedule document shows schedules, and it has none (author rule, 2026-12-06)', () => {
    expect(eventShowsSchedules({ schedules: [] })).toBe(false)
  })
})
