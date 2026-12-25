import { describe, expect, it } from 'vitest'

import { countPublisherFormChanges } from './publisher-form-changes'

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

describe('countPublisherFormChanges', () => {
  const opened = form({ firstname: 'Ana', kind: 'unbaptized', group: '' })

  it('counts the kind alone when its fields come in empty', () => {
    const now = form({ firstname: 'Ana', kind: 'baptized', group: '', baptismDate: '', nomination: 'none' })
    expect(countPublisherFormChanges(opened, now)).toBe(1)
  })

  it('counts those fields once filled in', () => {
    const now = form({ firstname: 'Ana', kind: 'baptized', group: '', baptismDate: '2020-05-01', nomination: 'elder' })
    expect(countPublisherFormChanges(opened, now)).toBe(3)
  })

  it('counts the kind alone when its fields go away with what they held', () => {
    const baptized = form({ kind: 'baptized', baptismDate: '2020-05-01', nomination: 'elder', isAnointed: 'on' })
    expect(countPublisherFormChanges(baptized, form({ kind: 'unbaptized' }))).toBe(1)
  })

  it('counts a value changed or removed, and nothing when it is put back', () => {
    expect(countPublisherFormChanges(opened, form({ firstname: 'Anna', kind: 'unbaptized', group: '4' }))).toBe(2)
    expect(countPublisherFormChanges(form({ phone: '06' }), form({ phone: '' }))).toBe(1)
    expect(countPublisherFormChanges(opened, form({ firstname: 'Ana', kind: 'unbaptized', group: '' }))).toBe(0)
  })
})
