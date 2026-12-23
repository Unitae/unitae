import { describe, expect, it } from 'vitest'
import type { HabitRule } from '~/features/events'
import { type AddableKind, suggestedMeeting } from './attendance-adding'

// Monday 12 October 2026.
const MONDAY = '2026-10-12'
let id = 0
const rule = (of: Partial<HabitRule> = {}): HabitRule => ({
  id: ++id,
  weekDay: 4,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-09-01',
  validUntil: null,
  ...of,
})
const kind = (of: Partial<AddableKind>): AddableKind => ({
  id: 1,
  name: 'Réunion de semaine',
  attendanceKind: 'midweek',
  wholeDays: false,
  rules: [rule()],
  ...of,
})

describe('suggestedMeeting', () => {
  it('is the week’s day its type’s repetition held, for a week without a meeting', () => {
    expect(suggestedMeeting([kind({})], 'midweek', MONDAY)).toEqual({ templateId: 1, day: '2026-10-15' })
  })

  it('takes Sunday as the end of the week', () => {
    const weekend = kind({ id: 2, attendanceKind: 'weekend', rules: [rule({ weekDay: 0 })] })
    expect(suggestedMeeting([kind({}), weekend], 'weekend', MONDAY)).toEqual({ templateId: 2, day: '2026-10-18' })
  })

  it('prefers the type of that kind whose repetition held that week', () => {
    const old = kind({ id: 3, rules: [rule({ weekDay: 2, validUntil: '2026-08-31', validFrom: '2025-09-01' })] })
    expect(suggestedMeeting([old, kind({ id: 4 })], 'midweek', MONDAY)).toEqual({ templateId: 4, day: '2026-10-15' })
  })

  // A week before the congregation repeated its meetings in Unitae: the weekday it repeats them on.
  it('takes the weekday of a repetition at another time when none held that week', () => {
    const later = kind({ id: 6, rules: [rule({ weekDay: 2, validFrom: '2027-01-01' })] })
    expect(suggestedMeeting([later], 'midweek', MONDAY)).toEqual({ templateId: 6, day: '2026-10-13' })
  })

  // A congregation moving its meeting mid-week: neither repetition holds that week on its own weekday.
  it('takes the weekday whose repetition is closest in time, never an older habit', () => {
    const moved = kind({
      id: 7,
      rules: [
        rule({ weekDay: 2, validFrom: '2019-01-01', validUntil: '2020-06-30' }),
        rule({ weekDay: 4, validFrom: '2025-09-01', validUntil: '2026-10-14' }),
        rule({ weekDay: 2, validFrom: '2026-10-15' }),
      ],
    })
    // Tuesday 13 is two days before its repetition starts; Thursday 15, one day after its own ended.
    expect(suggestedMeeting([moved], 'midweek', MONDAY)).toEqual({ templateId: 7, day: '2026-10-15' })
  })

  // A congregation that replaced a type keeps both counted: the closest repetition wins, whichever type comes first.
  it('compares every type of that kind, never only the first with a repetition', () => {
    const replaced = kind({ id: 8, rules: [rule({ weekDay: 2, validFrom: '2024-09-01', validUntil: '2025-10-01' })] })
    // Its repetition starts three days after that week's Thursday.
    const next = kind({ id: 9, rules: [rule({ weekDay: 4, validFrom: '2026-10-18' })] })
    expect(suggestedMeeting([replaced, next], 'midweek', MONDAY)).toEqual({ templateId: 9, day: '2026-10-15' })
  })

  it('is the Monday, with the first type of that kind, when it has no repetition', () => {
    const bare = kind({ id: 5, rules: [] })
    expect(suggestedMeeting([bare], 'midweek', MONDAY)).toEqual({ templateId: 5, day: MONDAY })
  })

  it('is nothing when no type counts that kind', () => {
    expect(suggestedMeeting([kind({})], 'weekend', MONDAY)).toBeNull()
  })
})
