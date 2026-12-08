import { describe, expect, it } from 'vitest'
import type { Rotation } from './rule-rotation'
import {
  answersOn,
  assigneesOn,
  holdersOf,
  type RuleHolder,
  readRuleAnswers,
  readRuleAssignees,
  storedRuleAnswers,
  storedRuleAssignees,
} from './rule-values'

describe('readRuleAnswers', () => {
  it('reads each answer by question id, a text or a person', () => {
    expect(
      readRuleAnswers({ '12': { value: 'Salle du Royaume', memberId: null }, '13': { value: '', memberId: 40 } }),
    ).toEqual({ 12: { value: 'Salle du Royaume', memberId: null }, 13: { value: '', memberId: 40 } })
  })

  it('leaves out what is not an answer: no object, a bad id, neither text nor person', () => {
    expect(readRuleAnswers(null)).toEqual({})
    expect(readRuleAnswers([])).toEqual({})
    expect(readRuleAnswers({ abc: { value: 'x' }, '0': { value: 'x' }, '5': 'x', '6': { memberId: 'x' } })).toEqual({})
  })
})

describe('readRuleAssignees', () => {
  it('reads each duty’s person by its template item id, leaving out a slot naming no member', () => {
    expect(readRuleAssignees({ '7': 40, '8': null, '9': '41', x: 42 })).toEqual({ 7: { kind: 'person', id: 40 } })
    expect(readRuleAssignees('nope')).toEqual({})
  })

  it('reads a duty given to a group or to a text beside a person', () => {
    expect(
      readRuleAssignees({ '7': 40, '8': { group: 3 }, '9': { text: '  Autre congrégation ' }, '10': { text: '   ' } }),
    ).toEqual({
      7: { kind: 'person', id: 40 },
      8: { kind: 'group', id: 3 },
      9: { kind: 'text', text: 'Autre congrégation' },
    })
  })

  it('leaves out one bad entry only: an unknown shape, a bad id, a text too long, both a group and a text', () => {
    expect(
      readRuleAssignees({
        '7': { kind: 'person', id: 40 },
        '8': { group: 0 },
        '9': { text: 'x'.repeat(121) },
        '10': { group: 4, text: 'Autre' },
        '11': { group: 5 },
      }),
    ).toEqual({ 11: { kind: 'group', id: 5 } })
  })
})

describe('storedRuleAssignees', () => {
  it('stores a person as the bare id it always was, a group and a text as an object', () => {
    expect(
      storedRuleAssignees({
        7: { kind: 'person', id: 40 },
        8: { kind: 'group', id: 3 },
        9: { kind: 'text', text: 'Autre' },
      }),
    ).toEqual({ 7: 40, 8: { group: 3 }, 9: { text: 'Autre' } })
  })

  it('reads back what it stored', () => {
    const assignees = { 7: { kind: 'person', id: 40 }, 8: { kind: 'group', id: 3 } } as const
    expect(readRuleAssignees(storedRuleAssignees({ ...assignees }))).toEqual(assignees)
  })
})

describe('rotating values', () => {
  it('stores an answer, rotating or not, as the repetition keeps it', () => {
    expect(storedRuleAnswers({ 12: { value: 'Salle', memberId: null } })).toEqual({
      12: { value: 'Salle', memberId: null },
    })
  })

  const rotation: Rotation<RuleHolder> = {
    turns: [{ kind: 'person', id: 40 }, { kind: 'group', id: 3 }, null],
    from: '2026-12-05',
    swaps: {},
  }

  it('reads a rotating duty beside a single one, keeping the position of an unreadable turn as empty', () => {
    expect(
      readRuleAssignees({
        '7': { turns: [40, { group: 3 }, { bad: true }], from: '2026-12-05' },
        '8': 41,
      }),
    ).toEqual({
      7: { turns: [{ kind: 'person', id: 40 }, { kind: 'group', id: 3 }, null], from: '2026-12-05', swaps: {} },
      8: { kind: 'person', id: 41 },
    })
  })

  it('drops a rotating duty whose first day is not a day, and keeps the others', () => {
    expect(readRuleAssignees({ '7': { turns: [40], from: 'nope' }, '8': 41 })).toEqual({
      8: { kind: 'person', id: 41 },
    })
  })

  it('reads a rotating answer, each turn a value or a person', () => {
    expect(
      readRuleAnswers({
        '12': {
          turns: [
            { value: 'Salle', memberId: null },
            { value: '', memberId: 40 },
          ],
          from: '2026-12-05',
        },
      }),
    ).toEqual({
      12: {
        turns: [
          { value: 'Salle', memberId: null },
          { value: '', memberId: 40 },
        ],
        from: '2026-12-05',
        swaps: {},
      },
    })
  })

  it('stores a rotating duty as its turns, and reads it back unchanged', () => {
    const entries = { 7: rotation, 8: { kind: 'person' as const, id: 41 } }
    const stored = storedRuleAssignees(entries)
    expect(stored).toEqual({
      7: { turns: [40, { group: 3 }, null], from: '2026-12-05' },
      8: 41,
    })
    expect(readRuleAssignees(stored)).toEqual(entries)
  })

  it('resolves the duties of one day: the turn of that week, nobody left out', () => {
    expect(assigneesOn({ 7: rotation, 8: { kind: 'person', id: 41 } }, '2026-12-12')).toEqual({
      7: { kind: 'group', id: 3 },
      8: { kind: 'person', id: 41 },
    })
    expect(assigneesOn({ 7: rotation }, '2026-12-05')).toEqual({ 7: { kind: 'person', id: 40 } })
    expect(assigneesOn({ 7: rotation }, '2026-12-19')).toEqual({})
  })

  it('resolves the answers of one day the same way', () => {
    const answers = {
      12: {
        turns: [
          { value: 'Salle', memberId: null },
          { value: 'Zoom', memberId: null },
        ],
        from: '2026-12-05',
        swaps: {},
      },
    }
    expect(answersOn(answers, '2026-12-12')).toEqual({ 12: { value: 'Zoom', memberId: null } })
  })

  it('lists every holder a rotation can give, whichever its week', () => {
    expect(holdersOf({ 7: rotation, 8: { kind: 'person', id: 41 } })).toEqual([
      { kind: 'person', id: 40 },
      { kind: 'group', id: 3 },
      { kind: 'person', id: 41 },
    ])
  })
})
