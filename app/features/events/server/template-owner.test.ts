import { describe, expect, it } from 'vitest'
import { ownerWhere, partsWhere } from './template-owner'

describe('a template item’s owner', () => {
  it('reads a kind’s items by the schedule templates the kind links (D2)', () => {
    expect(ownerWhere(4)).toEqual({ scheduleTemplate: { eventKinds: { some: { eventKindId: 4 } } } })
  })

  it('reads a schedule template’s items by the template alone', () => {
    expect(ownerWhere({ scheduleTemplateId: 9 })).toEqual({ scheduleTemplateId: 9 })
  })

  it('keeps the sort in the where of parts and duties', () => {
    // A template item's sort is its schedule template's kind (every one has a schedule template since 9e-2).
    expect(partsWhere({ scheduleTemplateId: 9 })).toEqual({
      AND: [{ scheduleTemplateId: 9 }, { scheduleTemplate: { kind: 'programme' } }],
    })
  })
})
