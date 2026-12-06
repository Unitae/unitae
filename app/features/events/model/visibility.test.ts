import { describe, expect, it } from 'vitest'
import { ScheduleStatus } from './schedule.type'
import { eventShowsSchedules } from './visibility'

const published = { status: ScheduleStatus.Published }
const draft = { status: ScheduleStatus.Draft }

describe('eventShowsSchedules (D46, D64)', () => {
  it('shows an event through any of its published schedules', () => {
    expect(eventShowsSchedules({ schedules: [draft, published] })).toBe(true)
  })

  it('hides an event whose schedules are all drafts', () => {
    expect(eventShowsSchedules({ schedules: [draft, draft] })).toBe(false)
  })

  it('shows an event holding no schedule at all: it has no status to hide it', () => {
    expect(eventShowsSchedules({ schedules: [] })).toBe(true)
  })
})
