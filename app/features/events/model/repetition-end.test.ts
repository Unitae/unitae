import { describe, expect, it } from 'vitest'
import { endOf, planChainEnd, planEndedEvents } from './repetition-end'

const at = (day: string, hour = '08:30') => new Date(`${day}T${hour}:00Z`)
const event = (id: number, day: string, state: 'untouched' | 'prepared' | 'own' | 'counted' = 'untouched') => ({
  id,
  startDate: at(day),
  endDate: at(day, '10:00'),
  allDay: false,
  occurrenceDay: day,
  state,
})
const rule = (id: number, validFrom: string, validUntil: string | null) => ({ id, weekDay: 3, validFrom, validUntil })
const NOW = at('2026-12-03', '09:00')

describe('planEndedEvents', () => {
  it('lets the untouched and the prepared go, and keeps those changed on their own or counted', () => {
    const planned = planEndedEvents(
      [
        event(1, '2026-12-09'),
        event(2, '2026-12-16', 'prepared'),
        event(3, '2026-12-23', 'own'),
        event(4, '2026-12-30', 'counted'),
      ],
      '2026-12-08',
      NOW,
    )
    expect(planned.map(each => [each.event.id, each.outcome])).toEqual([
      [1, 'goes'],
      [2, 'goes'],
      [3, 'own'],
      [4, 'counted'],
    ])
  })

  it('says nothing of its events up to its last day, and never takes one already begun', () => {
    const planned = planEndedEvents(
      [event(1, '2026-12-02'), event(2, '2026-12-03'), event(3, '2026-12-04')],
      '2026-12-02',
      NOW,
    )
    expect(planned.map(each => [each.event.id, each.outcome])).toEqual([
      [2, 'past'],
      [3, 'goes'],
    ])
  })
})

describe('planChainEnd', () => {
  const chain = [rule(1, '2026-11-04', '2026-12-31'), rule(2, '2027-01-01', null)]

  it('ends the one in force and takes away the changes starting after its last day', () => {
    expect(planChainEnd(chain, '2026-12-08')).toEqual({
      ended: [{ id: 1, validUntil: '2026-12-08' }],
      removed: [2],
      lengthened: null,
    })
  })

  it('ends only the part after a change it outlives', () => {
    expect(planChainEnd(chain, '2027-01-20')).toEqual({
      ended: [{ id: 2, validUntil: '2027-01-20' }],
      removed: [],
      lengthened: null,
    })
  })

  it('takes away a change alone on its eve', () => {
    expect(planChainEnd(chain, '2026-12-31')).toEqual({ ended: [], removed: [2], lengthened: null })
  })

  // Started on a Thursday by mistake and stopped the same day: no Wednesday of it ever came.
  it('takes a repetition away whole when none of its days came', () => {
    expect(planChainEnd([rule(1, '2026-12-03', null)], '2026-12-08').removed).toEqual([1])
    expect(planChainEnd([rule(1, '2026-12-03', null)], '2026-12-09')).toMatchObject({
      ended: [{ id: 1, validUntil: '2026-12-09' }],
      removed: [],
    })
    // Replaced before any of its days came, it is not what stops.
    const replaced = [rule(1, '2026-12-03', '2026-12-07'), rule(2, '2026-12-08', null)]
    expect(planChainEnd(replaced, '2026-12-08').removed).toEqual([2])
  })

  it('takes a repetition away whole when it ends before it starts', () => {
    expect(planChainEnd([rule(1, '2027-01-06', null)], '2027-01-05')).toEqual({
      ended: [],
      removed: [1],
      lengthened: null,
    })
  })

  it('lengthens the last one, or leaves it open', () => {
    const ending = [rule(1, '2026-11-04', '2026-12-31'), rule(2, '2027-01-01', '2027-01-31')]
    expect(planChainEnd(ending, '2027-03-31')).toEqual({
      ended: [],
      removed: [],
      lengthened: { id: 2, from: '2027-01-31', validUntil: '2027-03-31' },
    })
    expect(planChainEnd(ending, null)).toMatchObject({ lengthened: { id: 2, from: '2027-01-31', validUntil: null } })
  })

  it('changes nothing for the end it has', () => {
    const nothing = { ended: [], removed: [], lengthened: null }
    expect(planChainEnd([rule(1, '2026-11-04', '2026-12-31')], '2026-12-31')).toEqual(nothing)
    expect(planChainEnd([rule(1, '2026-11-04', null)], null)).toEqual(nothing)
  })

  it('ends the chain where its last one does', () => {
    expect(endOf(chain)).toBeNull()
    expect(endOf([rule(1, '2026-11-04', '2026-12-31'), rule(2, '2027-01-01', '2027-01-31')])).toBe('2027-01-31')
  })
})
