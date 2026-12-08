import { describe, expect, it } from 'vitest'
import { dutyRepetitionMark } from './duty-repetition-mark'

const people = new Map([[40, 'Alain Dubois']])
const groups = new Map([[3, 'Groupe 3']])

describe('dutyRepetitionMark', () => {
  it('names the repetition’s holder as the picker values it, and as its label reads', () => {
    expect(dutyRepetitionMark(7, { 7: { kind: 'person', id: 40 } }, people, groups)).toEqual({
      value: '40',
      label: 'Alain Dubois',
    })
    expect(dutyRepetitionMark(7, { 7: { kind: 'group', id: 3 } }, people, groups)).toEqual({
      value: 'group:3',
      label: 'Groupe 3',
    })
    expect(dutyRepetitionMark(7, { 7: { kind: 'text', text: 'Autre' } }, people, groups)).toEqual({
      value: 'text:Autre',
      label: 'Autre',
    })
  })

  it('is nobody, with no label, for a duty the repetition names no holder of, or a person or group who is gone', () => {
    expect(dutyRepetitionMark(7, {}, people, groups)).toEqual({ value: '', label: '' })
    expect(dutyRepetitionMark(7, { 7: { kind: 'person', id: 99 } }, people, groups)).toEqual({
      value: '99',
      label: '',
    })
    expect(dutyRepetitionMark(7, { 7: { kind: 'group', id: 98 } }, people, groups)).toEqual({
      value: 'group:98',
      label: '',
    })
  })
})
