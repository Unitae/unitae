import { describe, expect, it, vi } from 'vitest'
import { carryInForm } from './restored-in-form.server'

// A 2.30 archive's « Dans le formulaire » (D59), carried onto the congregation's own duties template the archive's merged
// into: never on a programme template, and an older archive leaves the link alone.

const dbWith = () => {
  const updateMany = vi.fn(() => Promise.resolve({ count: 1 }))
  return { db: { eventKindScheduleTemplate: { updateMany } } as never, updateMany }
}

describe('carryInForm', () => {
  it('writes the archive’s flag onto the merged duties template’s link', async () => {
    const { db, updateMany } = dbWith()
    await carryInForm(db, { eventKindId: 4, inForm: true }, { id: 12, kind: 'duty' }, 1)
    expect(updateMany).toHaveBeenCalledWith({
      where: { eventKindId: 4, scheduleTemplateId: 12, congregationId: 1 },
      data: { inForm: true },
    })
  })

  it('leaves a programme template’s link, and any link of an older archive, alone', async () => {
    const { db, updateMany } = dbWith()
    await carryInForm(db, { eventKindId: 4, inForm: true }, { id: 11, kind: 'programme' }, 1)
    await carryInForm(db, { eventKindId: 4 }, { id: 12, kind: 'duty' }, 1)
    expect(updateMany).not.toHaveBeenCalled()
  })
})
