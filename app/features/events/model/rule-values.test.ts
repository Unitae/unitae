import { describe, expect, it } from 'vitest'
import { readRuleAnswers, readRuleAssignees } from './rule-values'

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
    expect(readRuleAssignees({ '7': 40, '8': null, '9': '41', x: 42 })).toEqual({ 7: 40 })
    expect(readRuleAssignees('nope')).toEqual({})
  })
})
