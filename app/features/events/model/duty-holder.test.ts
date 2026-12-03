import { describe, expect, it } from 'vitest'
import { dutyHolder, dutyHolderLabel, isDutyHeld, isHeldOnPage } from './duty-holder'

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

  it('does not read a row without its three columns', () => {
    // @ts-expect-error a reader that forgets the group and the text would take a held duty for an open one
    expect(isDutyHeld({ assigneeId: null })).toBe(false)
    // @ts-expect-error the same with the text alone forgotten
    expect(isDutyHeld({ assigneeId: null, assigneeGroupId: 3 })).toBe(true)
  })
})

describe('isHeldOnPage', () => {
  it('reads a page’s holder, absent when a person or nobody holds it', () => {
    expect(isHeldOnPage({ assigneeId: null, holder: { kind: 'text', text: 'Mairie' } })).toBe(true)
    expect(isHeldOnPage({ assigneeId: 7 })).toBe(true)
    expect(isHeldOnPage({ assigneeId: null })).toBe(false)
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
