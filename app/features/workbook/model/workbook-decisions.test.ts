import { describe, expect, it } from 'vitest'
import { confirmsBeforeValidating, decisionsOf, peopleTold, type WorkbookAnswers } from './workbook-decisions'
import type { WorkbookProposalView } from './workbook-planning.type'

const week = { start: '2031-09-01', reading: 'Genesis 1', issue: '2031-09' }

function viewOf(overrides: Partial<WorkbookProposalView>): WorkbookProposalView {
  return {
    week,
    published: true,
    noTypedParts: false,
    items: {},
    added: [],
    unplaced: [],
    fingerprint: 'fp',
    ...overrides,
  }
}

describe('decisionsOf', () => {
  it('keeps the removals answered keep, and sends the placements and the fingerprint as they are', () => {
    const answers: WorkbookAnswers = {
      removals: { 4: 'keep', 7: 'remove' },
      place: { 'part-2': 9, 'part-3': null },
    }
    expect(decisionsOf(answers, 'fp-1')).toEqual({
      fingerprint: 'fp-1',
      keep: [4],
      place: { 'part-2': 9, 'part-3': null },
    })
  })
})

describe('peopleTold', () => {
  it('tells nobody on a draft programme', () => {
    const proposal = viewOf({
      published: false,
      items: { 4: { change: 'remove', people: ['Ana'], needsDecision: false, told: ['Ana'] } },
    })
    expect(peopleTold(proposal, { removals: {}, place: {} })).toEqual([])
  })

  it('leaves external speakers out: they are named on the page but never told', () => {
    const proposal = viewOf({
      items: {
        4: { change: 'remove', people: ['Visiting speaker', 'Ana'], needsDecision: false, told: ['Ana'] },
      },
    })
    expect(peopleTold(proposal, { removals: {}, place: {} })).toEqual(['Ana'])
  })

  it('tells the people of a retyped part, and of a removal the person answered remove', () => {
    const proposal = viewOf({
      items: {
        1: {
          change: 'retype',
          topic: 'Topic',
          durationMin: 5,
          previousDurationMin: null,
          fromTypeName: null,
          toTypeName: 'Talk',
          people: ['Ben'],
          told: ['Ben'],
        },
        2: { change: 'remove', people: ['Cleo'], needsDecision: true, told: ['Cleo'] },
        3: { change: 'remove', people: ['Dan'], needsDecision: true, told: ['Dan'] },
      },
    })
    const answers: WorkbookAnswers = { removals: { 2: 'remove', 3: 'keep' }, place: {} }
    expect(peopleTold(proposal, answers).sort()).toEqual(['Ben', 'Cleo'])
  })
})

describe('confirmsBeforeValidating', () => {
  const fill = { change: 'fill' as const, topic: 'Topic', durationMin: 10, previousDurationMin: null }
  const unplaced = { key: 'part-2', number: 2, title: 'Invented', minutes: 5, candidates: [] }

  it('submits straight away on a published programme whose proposal changes nothing', () => {
    expect(confirmsBeforeValidating(viewOf({ published: true }))).toBe(false)
  })

  it('asks first on a published programme the proposal changes', () => {
    expect(confirmsBeforeValidating(viewOf({ published: true, items: { 2: fill } }))).toBe(true)
    expect(confirmsBeforeValidating(viewOf({ published: true, unplaced: [unplaced] }))).toBe(true)
  })

  it('never asks on a draft', () => {
    expect(confirmsBeforeValidating(viewOf({ published: false, items: { 2: fill } }))).toBe(false)
  })
})
