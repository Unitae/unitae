import { describe, expect, it } from 'vitest'
import {
  partOfDay,
  planWeekAgenda,
  type WeekInput,
  type WeekRule,
  type WeekTask,
} from '~/features/display-board/model/week-agenda'
import { namesakesOf, shortPersonName } from '~/features/display-board/model/week-agenda-names'

const TODAY = '2026-12-06'
const everyone = { kind: 'everyone' as const }
const person = (id: number, firstname: string, lastname: string) => ({
  id,
  firstname,
  lastname,
  anonymizedAt: null,
})

function rule(over: Partial<WeekRule> & { id: number; weekDay: number }): WeekRule {
  return {
    startTime: '09:30',
    name: null,
    validFrom: '2026-01-01',
    validUntil: null,
    generatedUntil: '2027-02-06',
    format: null,
    fields: [{ id: 1, lines: ['Salle du Royaume'] }],
    tasks: [],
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
    expect(partOfDay('13:59')).toBe('noon')
    expect(partOfDay('14:00')).toBe('afternoon')
    expect(partOfDay('16:59')).toBe('afternoon')
    expect(partOfDay('17:00')).toBe('evening')
  })
})

describe('planWeekAgenda', () => {
  it('always carries the four parts, and lists every day Monday to Sunday', () => {
    const plan = planWeekAgenda(input([]))
    expect(plan.parts).toEqual(['morning', 'noon', 'afternoon', 'evening'])
    expect(plan.days.map(day => day.weekDay)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(plan.days.every(day => day.empty)).toBe(true)
  })

  it('places a repetition in its weekday and part, and leaves a day without a meeting blank', () => {
    const plan = planWeekAgenda(input([rule({ id: 1, weekDay: 0, startTime: '17:45' })]))
    const sunday = plan.days.find(day => day.weekDay === 0)
    expect(sunday?.empty).toBe(false)
    expect(sunday?.parts.evening).toHaveLength(1)
    expect(plan.days.find(day => day.weekDay === 1)?.empty).toBe(true)
  })

  it('takes an untimed repetition as a row by its name', () => {
    const plan = planWeekAgenda(
      input([rule({ id: 2, weekDay: 6, startTime: null, name: 'Prédication par groupe', fields: [] })]),
    )
    expect(plan.days.find(day => day.weekDay === 6)?.untimed).toEqual([
      expect.objectContaining({ kind: 'rule', title: 'Prédication par groupe' }),
    ])
  })

  it('merges Saturday and Sunday when they print the same thing, and not otherwise', () => {
    const same = planWeekAgenda(input([rule({ id: 1, weekDay: 6 }), rule({ id: 2, weekDay: 0 })]))
    expect(same.weekendShared).toBe(true)
    const differs = planWeekAgenda(
      input([rule({ id: 1, weekDay: 6 }), rule({ id: 2, weekDay: 0, startTime: '14:30' })]),
    )
    expect(differs.weekendShared).toBe(false)
  })

  it('does not merge the weekend on the reader’s own group mark', () => {
    const groups = (weekDay: number, id: number) =>
      rule({ id, weekDay, audience: { kind: 'groups', groups: [{ id: 10, name: 'CENTRE' }] } })
    const plan = planWeekAgenda(
      input([groups(6, 1), groups(0, 2)], { viewer: { screen: true, groupId: 10, canAct: false } }),
    )
    expect(plan.weekendShared).toBe(true)
  })

  it('names each holder « Prénom N. », alone for one task and with its label for several', () => {
    const one: WeekTask[] = [{ label: 'Conducteur', holder: { kind: 'person', person: person(1, 'Marie', 'Dupont') } }]
    const several: WeekTask[] = [
      { label: 'Conducteur', holder: { kind: 'person', person: person(1, 'Marie', 'Dupont') } },
      { label: 'Territoire', holder: { kind: 'group', name: 'nord' } },
      { label: 'Accueil', holder: { kind: 'text', text: 'Au portail' } },
      { label: 'Son', holder: null },
    ]
    const plan = planWeekAgenda(
      input([rule({ id: 1, weekDay: 2, tasks: one }), rule({ id: 2, weekDay: 3, tasks: several })]),
    )
    expect(plan.days.find(day => day.weekDay === 2)?.parts.morning?.[0]).toMatchObject({
      holders: [{ label: null, name: 'Marie D.' }],
    })
    expect(plan.days.find(day => day.weekDay === 3)?.parts.morning?.[0]).toMatchObject({
      holders: [
        { label: 'Conducteur', name: 'Marie D.' },
        { label: 'Territoire', name: 'NORD' },
        { label: 'Accueil', name: 'Au portail' },
        { label: 'Son', name: null },
      ],
    })
  })

  it('prints namesakes in full', () => {
    const a = person(1, 'Marie', 'Dupont')
    const b = person(2, 'Marie', 'Durand')
    const names = namesakesOf([
      { kind: 'person', person: a },
      { kind: 'person', person: b },
    ])
    expect(shortPersonName(a, names.has(1))).toBe('Marie DUPONT')
    expect(shortPersonName(b, names.has(2))).toBe('Marie DURAND')
    expect(shortPersonName(a, false)).toBe('Marie D.')
  })

  it('attaches the format to the cell, and leaves it out when none is set', () => {
    const plan = planWeekAgenda(input([rule({ id: 1, weekDay: 1, format: 'hybrid' }), rule({ id: 2, weekDay: 4 })]))
    expect(plan.days.find(day => day.weekDay === 1)?.parts.morning?.[0]).toMatchObject({ format: 'hybrid' })
    expect(plan.days.find(day => day.weekDay === 4)?.parts.morning?.[0]).toMatchObject({ format: null })
  })

  it('lists a repetition starting in the horizon among the changes to come, under its new details', () => {
    const current = rule({ id: 3, weekDay: 3, startTime: '09:30', validUntil: '2027-01-02' })
    const next = rule({ id: 4, weekDay: 3, startTime: '18:00', validFrom: '2027-01-03', format: 'remote' })
    const plan = planWeekAgenda(input([current, next]))
    expect(plan.days.find(day => day.weekDay === 3)?.parts.morning?.[0]).toMatchObject({ time: '09:30' })
    expect(plan.changes).toContainEqual(
      expect.objectContaining({ kind: 'starts', startsOn: '2027-01-03', time: '18:00', format: 'remote' }),
    )
  })

  it('lists a repetition ending in the horizon with no successor as a change to come', () => {
    const ending = rule({ id: 5, weekDay: 2, validUntil: '2027-01-20' })
    const plan = planWeekAgenda(input([ending]))
    expect(plan.changes).toContainEqual(expect.objectContaining({ kind: 'ends', endsOn: '2027-01-20', weekDay: 2 }))
  })

  it('leaves out repetitions for chosen people only', () => {
    const plan = planWeekAgenda(input([rule({ id: 6, weekDay: 4, audience: { kind: 'other' } })]))
    expect(plan.days.every(day => day.empty)).toBe(true)
  })

  it('collapses one repetition per group into a group cell, marking the reader’s group on screen only', () => {
    const groups = [
      rule({ id: 7, weekDay: 0, audience: { kind: 'groups', groups: [{ id: 10, name: 'Groupe Centre' }] } }),
      rule({ id: 8, weekDay: 0, audience: { kind: 'groups', groups: [{ id: 11, name: 'Groupe Est' }] } }),
    ]
    const screen = planWeekAgenda(input(groups, { viewer: { screen: true, groupId: 10, canAct: false } }))
    const cell = screen.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(cell).toMatchObject({ kind: 'groups', common: { time: '09:30' } })
    expect(cell?.kind === 'groups' && cell.groups.map(g => [g.name, g.mine])).toEqual([
      ['GROUPE CENTRE', true],
      ['GROUPE EST', false],
    ])
    const paper = planWeekAgenda(input(groups))
    const printed = paper.days.find(day => day.weekDay === 0)?.parts.morning?.[0]
    expect(printed?.kind === 'groups' && printed.groups.some(g => g.mine)).toBe(false)
  })

  it('lists a deleted occurrence as a cancelled change', () => {
    const rules = [rule({ id: 9, weekDay: 3, validFrom: '2026-12-01', generatedUntil: '2026-12-31' })]
    const plan = planWeekAgenda(input(rules, { occurrences: [{ ruleId: 9, occurrenceDay: '2026-12-16' }] }))
    expect(plan.changes.filter(change => change.kind === 'none')).toEqual([
      { kind: 'none', day: '2026-12-09', group: null },
      { kind: 'none', day: '2026-12-23', group: null },
      { kind: 'none', day: '2026-12-30', group: null },
    ])
  })
})
