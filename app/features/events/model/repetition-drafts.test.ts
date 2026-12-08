import { describe, expect, it } from 'vitest'
import type { KindField } from '~/features/events/model/kind-field.type'
import { answerStillThere, draftValueOf, holderStillThere } from '~/features/events/model/repetition-drafts'
import type { RuleEntry } from '~/features/events/model/rule-rotation'
import type { RuleHolder } from '~/features/events/model/rule-values'

const field = (type: KindField['type'], options: string[] = []) =>
  ({ id: 1, name: 'Lieu', type, options, sort: 0 }) as unknown as KindField

describe('answerStillThere', () => {
  it('keeps a person answer while that person is still with the congregation', () => {
    const stillThere = answerStillThere(field('person'), [{ id: 7 }])
    expect(stillThere({ value: '', memberId: 7 })).toBe(true)
    expect(stillThere({ value: '', memberId: 8 })).toBe(false)
  })

  it('keeps a choice answer only while the question still offers it, or while it is blank', () => {
    const stillThere = answerStillThere(field('choice', ['Salle', 'Jardin']), [])
    expect(stillThere({ value: 'Jardin', memberId: null })).toBe(true)
    expect(stillThere({ value: 'Garage', memberId: null })).toBe(false)
    expect(stillThere({ value: '', memberId: null })).toBe(true)
  })

  it('keeps a text, a date or a link answer', () => {
    expect(answerStillThere(field('text'), [])({ value: 'Ancienne salle', memberId: null })).toBe(true)
  })
})

describe('holderStillThere', () => {
  const duty = { allowsGroup: true, allowsText: false }

  it('keeps a person holder while the person is still with the congregation', () => {
    const stillThere = holderStillThere(duty, [{ id: 3 }], [])
    expect(stillThere({ kind: 'person', id: 3 })).toBe(true)
    expect(stillThere({ kind: 'person', id: 4 })).toBe(false)
  })

  it('keeps a group holder while the group exists and the duty still takes groups', () => {
    const holder: RuleHolder = { kind: 'group', id: 5 }
    expect(holderStillThere(duty, [], [{ id: 5 }] as never)(holder)).toBe(true)
    expect(holderStillThere(duty, [], [])(holder)).toBe(false)
    expect(holderStillThere({ allowsGroup: false, allowsText: false }, [], [{ id: 5 }] as never)(holder)).toBe(false)
  })

  it('keeps a text holder only while the duty still takes texts', () => {
    const holder: RuleHolder = { kind: 'text', text: 'Frère Dupont' }
    expect(holderStillThere({ allowsGroup: false, allowsText: true }, [], [])(holder)).toBe(true)
    expect(holderStillThere({ allowsGroup: false, allowsText: false }, [], [])(holder)).toBe(false)
  })
})

describe('draftValueOf', () => {
  it('reads a single value as « Toujours » with no turn yet', () => {
    expect(draftValueOf({ kind: 'person', id: 1 }, '2026-12-08', () => true)).toEqual({
      mode: 'always',
      turns: [],
      from: '2026-12-08',
    })
  })

  it('reads a stored rotation turn by turn: a turn still there, a turn gone, an empty one', () => {
    const entry: RuleEntry<RuleHolder> = {
      turns: [{ kind: 'person', id: 1 }, { kind: 'person', id: 2 }, null],
      from: '2026-12-07',
      swaps: {},
    }
    const draft = draftValueOf(entry, '2026-12-08', turn => turn.kind === 'person' && turn.id === 1)
    expect(draft).toEqual({
      mode: 'rotation',
      from: '2026-12-07',
      turns: [
        { kind: 'value', value: { kind: 'person', id: 1 } },
        { kind: 'removed', stored: { kind: 'person', id: 2 } },
        { kind: 'blank' },
      ],
    })
  })
})
