import { describe, expect, it } from 'vitest'
import { dutyHolderValue } from '~/features/events/model/duty-holder'
import { assignServiceSchema } from './assign-service.schema'

const holder = (assigneeId?: string) => {
  const parsed = assignServiceSchema.safeParse({ itemId: '1', assigneeId })
  return parsed.success ? parsed.data.assigneeId : 'refused'
}

// One field says who holds a duty, as the picker writes it (dutyHolderValue): the previous image, which reads a number
// there, refuses a group or a text rather than clear the duty.
describe('assignServiceSchema', () => {
  it('reads nobody, a person, a group and a text', () => {
    expect(holder()).toEqual({ kind: 'none' })
    expect(holder('')).toEqual({ kind: 'none' })
    expect(holder('none')).toEqual({ kind: 'none' })
    expect(holder('12')).toEqual({ kind: 'person', id: 12 })
    expect(holder('group:3')).toEqual({ kind: 'group', id: 3 })
    expect(holder('text:Assemblée de Vénissieux')).toEqual({ kind: 'text', text: 'Assemblée de Vénissieux' })
  })

  it('reads an empty text as one, which the server refuses, never as nobody', () => {
    expect(holder('text:')).toEqual({ kind: 'text', text: '' })
  })

  it('keeps a text whole, whatever it holds', () => {
    expect(holder('text:group:3')).toEqual({ kind: 'text', text: 'group:3' })
    expect(holder('text:12')).toEqual({ kind: 'text', text: '12' })
  })

  it('refuses anything else', () => {
    for (const value of ['abc', 'group:', 'group:x', '-1', '0', '1.5', 'group:0', '99999999999', 'group:99999999999'])
      expect(holder(value)).toBe('refused')
  })

  it('reads what the picker writes', () => {
    for (const each of [
      { kind: 'none' },
      { kind: 'person', id: 12 },
      { kind: 'group', id: 3 },
      { kind: 'text', text: 'Mairie' },
    ] as const) {
      expect(holder(dutyHolderValue(each))).toEqual(each)
    }
  })
})
