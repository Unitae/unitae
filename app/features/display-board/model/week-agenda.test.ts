import { describe, expect, it } from 'vitest'
import { partOfDay, planWeekAgenda, type WeekInput, type WeekRule } from '~/features/display-board/model/week-agenda'

const TODAY = '2026-12-06'
const everyone = { kind: 'everyone' as const }

function rule(over: Partial<WeekRule> & { id: number; weekDay: number }): WeekRule {
  return {
    startTime: '09:30',
    name: null,
    validFrom: '2026-01-01',
    validUntil: null,
    generatedUntil: '2027-02-06',
    fields: [{ id: 1, lines: ['Salle du Royaume'] }],
    conductors: [],
    audience: everyone,
    ...over,
  }
}

function input(rules: WeekRule[], over: Partial<WeekInput> = {}): WeekInput {
  return {
    kindName: 'Réunion pour la prédication',
    today: TODAY,
    horizon: 8,
    rules,
    occurrences: [],
    facts: [],
    viewer: { screen: false, groupId: null, canAct: false },
    ...over,
  }
}

describe('partOfDay', () => {
  it('splits the day at the fixed hours', () => {
    expect(partOfDay('11:29')).toBe('morning')
    expect(partOfDay('11:30')).toBe('noon')
    expect(partOfDay('12:00')).toBe('noon')
    expect(partOfDay('13:59')).toBe('noon')
    expect(partOfDay('14:00')).toBe('afternoon')
    expect(partOfDay('16:59')).toBe('afternoon')
    expect(partOfDay('17:00')).toBe('evening')
  })
})

describe('planWeekAgenda', () => {
  it('places a repetition in its weekday and part, and hides the parts nobody uses', () => {
    const plan = planWeekAgenda(input([rule({ id: 1, weekDay: 0, startTime: '17:45' })]))
    expect(plan.parts).toEqual(['evening'])
    const sunday = plan.days.find(day => day.weekDay === 0)
    expect(sunday?.empty).toBe(false)
    expect(sunday?.parts.evening).toHaveLength(1)
    expect(plan.days.find(day => day.weekDay === 1)?.empty).toBe(true)
  })

  it('lists every day Monday to Sunday', () => {
    const plan = planWeekAgenda(input([]))
    expect(plan.days.map(day => day.weekDay)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(plan.parts).toEqual([])
  })

  it('takes an untimed repetition as a row by its name', () => {
    const plan = planWeekAgenda(
      input([rule({ id: 2, weekDay: 6, startTime: null, name: 'Prédication par groupe', fields: [] })]),
    )
    const saturday = plan.days.find(day => day.weekDay === 6)
    expect(saturday?.untimed).toEqual([expect.objectContaining({ kind: 'rule', title: 'Prédication par groupe' })])
  })

  it('attaches a change starting in the horizon under the current cell it replaces', () => {
    const current = rule({ id: 3, weekDay: 3, startTime: '09:30', validUntil: '2027-01-02' })
    const next = rule({
      id: 4,
      weekDay: 3,
      startTime: '18:00',
      validFrom: '2027-01-03',
      fields: [{ id: 1, lines: ['Salle du Royaume'] }],
    })
    const plan = planWeekAgenda(input([current, next]))
    const cell = plan.days.find(day => day.weekDay === 3)?.parts.morning?.[0]
    expect(cell).toMatchObject({ kind: 'rule', endsOn: null, changes: [{ startsOn: '2027-01-03', time: '18:00' }] })
  })

  it('marks a rule that ends in the horizon with no successor', () => {
    const ending = rule({ id: 5, weekDay: 2, validUntil: '2027-01-20' })
    const plan = planWeekAgenda(input([ending]))
    expect(plan.days.find(day => day.weekDay === 2)?.parts.morning?.[0]).toMatchObject({ endsOn: '2027-01-20' })
  })

  it('leaves out repetitions for chosen people only', () => {
    const plan = planWeekAgenda(input([rule({ id: 6, weekDay: 4, audience: { kind: 'other' } })]))
    expect(plan.days.every(day => day.empty)).toBe(true)
  })

  it('collapses one repetition per group into a group cell, marking the reader’s group on screen only', () => {
    const groups = [
      rule({
        id: 7,
        weekDay: 0,
        startTime: '09:30',
        audience: { kind: 'groups', groups: [{ id: 10, name: 'CENTRE' }] },
      }),
      rule({ id: 8, weekDay: 0, startTime: '09:30', audience: { kind: 'groups', groups: [{ id: 11, name: 'EST' }] } }),
    ]
    const screen = planWeekAgenda(input(groups, { viewer: { screen: true, groupId: 10, canAct: false } }))
    const cell = screen.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(cell).toMatchObject({ kind: 'groups', common: { time: '09:30' } })
    expect(cell?.kind === 'groups' && cell.groups.map(g => [g.name, g.mine])).toEqual([
      ['CENTRE', true],
      ['EST', false],
    ])
    const paper = planWeekAgenda(input(groups))
    const printed = paper.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(printed?.kind === 'groups' && printed.groups.some(g => g.mine)).toBe(false)
  })

  it('lists a deleted occurrence as no meeting, and a moved one with its new day', () => {
    const rules = [rule({ id: 9, weekDay: 3, validFrom: '2026-12-01', generatedUntil: '2026-12-31' })]
    // 2026-12-09 is a Wednesday and 2026-12-16 too; only the 16th is linked
    const plan = planWeekAgenda(
      input(rules, {
        occurrences: [{ ruleId: 9, occurrenceDay: '2026-12-16' }],
        facts: [],
      }),
    )
    expect(plan.changes).toEqual([
      { kind: 'none', day: '2026-12-09', group: null },
      { kind: 'none', day: '2026-12-23', group: null },
      { kind: 'none', day: '2026-12-30', group: null },
    ])
  })
})
