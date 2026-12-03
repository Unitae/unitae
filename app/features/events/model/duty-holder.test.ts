import { describe, expect, it } from 'vitest'
import { dutyHolder, dutyHolderLabel, isDutyHeld } from './duty-holder'

const open = { assigneeId: null, assigneeGroupId: null, assigneeText: null }

describe('isDutyHeld', () => {
  it('is held by a person, a group or a text', () => {
    expect(isDutyHeld({ ...open, assigneeId: 7 })).toBe(true)
    expect(isDutyHeld({ ...open, assigneeGroupId: 3 })).toBe(true)
    expect(isDutyHeld({ ...open, assigneeText: 'Assemblée de Vénissieux' })).toBe(true)
  })

  it('is open with none of them', () => {
    expect(isDutyHeld(open)).toBe(false)
  })

  it('reads a page’s holder too, absent when a person or nobody holds it', () => {
    expect(isDutyHeld({ assigneeId: null, holder: { kind: 'text', text: 'Mairie' } })).toBe(true)
    expect(isDutyHeld({ assigneeId: 7 })).toBe(true)
    expect(isDutyHeld({ assigneeId: null })).toBe(false)
  })
})

describe('dutyHolder', () => {
  it('is the group, with what names it', () => {
    expect(dutyHolder({ assigneeGroup: { id: 3, name: 'Groupe Nord' }, assigneeText: null })).toEqual({
      kind: 'group',
      id: 3,
      name: 'Groupe Nord',
    })
  })

  it('is the text as written', () => {
    expect(dutyHolder({ assigneeGroup: null, assigneeText: 'Assemblée de Vénissieux' })).toEqual({
      kind: 'text',
      text: 'Assemblée de Vénissieux',
    })
  })

  it('is neither when a person or nobody holds it', () => {
    expect(dutyHolder({ assigneeGroup: null, assigneeText: null })).toBeNull()
  })
})

describe('dutyHolderLabel', () => {
  it('writes a group as the app writes groups, a text untouched', () => {
    expect(dutyHolderLabel({ kind: 'group', id: 3, name: 'Groupe Nord' })).toBe('GROUPE NORD')
    expect(dutyHolderLabel({ kind: 'text', text: 'Assemblée de Vénissieux' })).toBe('Assemblée de Vénissieux')
  })
})
