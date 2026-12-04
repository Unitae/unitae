import { describe, expect, it } from 'vitest'
import { kindHabit } from '~/features/events/model/kind-habit'
import type { CreationTemplate } from '~/features/events/model/programme-creation'
import { templateLine } from './creation-labels'

const rule = (id: number, weekDay: number) => ({
  id,
  weekDay,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-09-01',
  validUntil: null,
})
const line = (rules: ReturnType<typeof rule>[], of: Partial<CreationTemplate> = {}) =>
  templateLine({
    id: 1,
    name: 'Réunion',
    color: '#000000',
    habit: kindHabit(rules, '2026-12-02'),
    wholeDays: false,
    durationDays: 1,
    schedules: [],
    fields: [],
    audience: null,
    ...of,
  })

// A kind has no day or hours of its own (D77): the card says what its repetitions do.
describe('templateLine', () => {
  it('says the usual day and hours of one repetition, or its days', () => {
    expect(line([rule(1, 4)])).toBe('Habituellement le jeudi · 19:00 – 20:45')
    expect(line([rule(1, 4)], { wholeDays: true, durationDays: 7 })).toBe('Habituellement le jeudi · 7 jours')
  })

  it('counts several on different days, whose hours differ', () => {
    expect(line([rule(1, 4), rule(2, 1)])).toBe('2 récurrences')
  })

  it('says nothing of one that does not come back, but its days', () => {
    expect(line([])).toBe('')
    expect(line([], { wholeDays: true, durationDays: 3 })).toBe('3 jours')
  })
})
