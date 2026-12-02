import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { hoursLabel } from './creation-labels'

describe('hoursLabel', () => {
  it('reads a moment as its hours and whole days as their number', () => {
    expect(hoursLabel({ startTime: '19:00', endTime: '20:45' })).toBe('19:00 – 20:45')
    expect(hoursLabel({ startTime: '19:00', endTime: '20:45', wholeDays: false, durationDays: 1 })).toBe(
      '19:00 – 20:45',
    )
    expect(hoursLabel({ startTime: '19:00', endTime: '20:45', wholeDays: true, durationDays: 7 })).toBe(
      m.events_kind_days({ count: 7 }),
    )
  })
})
