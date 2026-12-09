// Pins the week helpers before dayInSameWeek and weeksDone share mondayOf: every day of two year boundaries, every weekday.
import { describe, expect, it } from 'vitest'
import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { weeksDone } from '~/features/events/model/repetition-change'
import { addDays } from '~/shared/utils/calendar-day'

const WEEKDAY = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()
// Independent of the code under test: the Monday on or before `day`, by counting back from its weekday.
const monday = (day: string) => {
  let back = 0
  while (WEEKDAY(addDays(day, -back)) !== 1) back += 1
  return addDays(day, -back)
}
const sundayOfWeekOf = (day: string) => addDays(monday(day), 6)

function daysFrom(first: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(first, index))
}

describe('dayInSameWeek', () => {
  it('has literal values across the year end, Sunday being the last day of its week', () => {
    expect(dayInSameWeek('2026-12-06', 1)).toBe('2026-11-30')
    expect(dayInSameWeek('2026-12-06', 0)).toBe('2026-12-06')
    expect(dayInSameWeek('2026-12-07', 0)).toBe('2026-12-13')
    expect(dayInSameWeek('2027-01-01', 4)).toBe('2026-12-31')
    expect(dayInSameWeek('2028-02-29', 2)).toBe('2028-02-29')
  })

  it('is the day of that weekday in the Monday-to-Sunday week of every day, two years across', () => {
    for (const day of [...daysFrom('2026-12-21', 21), ...daysFrom('2028-02-20', 21)]) {
      for (let weekDay = 0; weekDay <= 6; weekDay += 1) {
        const expected = addDays(monday(day), weekDay === 0 ? 6 : weekDay - 1)
        expect(dayInSameWeek(day, weekDay), `${day} weekDay ${weekDay}`).toBe(expected)
      }
    }
  })
})

describe('weeksDone', () => {
  it('has literal values for each weekday, the year end included', () => {
    expect(weeksDone('2027-01-03', 0)).toBe('2027-01-03')
    expect(weeksDone('2027-01-03', 5)).toBe('2027-01-03')
    expect(weeksDone('2027-01-06', 6)).toBe('2027-01-03')
    expect(weeksDone('2027-01-06', 1)).toBe('2027-01-10')
  })

  it('is the Sunday of the week of the last rule weekday on or before the mark, for every mark of two months', () => {
    for (const mark of daysFrom('2027-01-01', 60)) {
      for (let weekDay = 0; weekDay <= 6; weekDay += 1) {
        // Last day on or before the mark with the rule's weekday, then the Sunday of its week.
        let last = mark
        while (WEEKDAY(last) !== weekDay) last = addDays(last, -1)
        expect(weeksDone(mark, weekDay), `${mark} weekDay ${weekDay}`).toBe(sundayOfWeekOf(last))
      }
    }
  })

  it('is null before any mark', () => {
    expect(weeksDone(null, 4)).toBeNull()
  })
})
