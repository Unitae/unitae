import { describe, expect, it } from 'vitest'
import { readRuleAnswers, readRuleAssignees, storedRuleAssignees } from './rule-values'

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
