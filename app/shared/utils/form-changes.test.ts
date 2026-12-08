import { describe, expect, it } from 'vitest'
import { countChangedFields, formFingerprint } from './form-changes'

function form(entries: [string, string][]): FormData {
  const data = new FormData()
  for (const [name, value] of entries) data.append(name, value)
  return data
}

describe('countChangedFields', () => {
  it('counts the fields whose values differ, including ones that appeared or went away', () => {
    const before = form([
      ['number', '12'],
      ['street', 'rue des Coteaux'],
      ['zip', '69100'],
    ])
    const after = form([
      ['number', '12'],
      ['street', 'Rue des Coteaux'],
      ['latitude', '45.76'],
    ])
    expect(countChangedFields(before, after)).toBe(3)
  })

  it('finds nothing when every value is back to what it was', () => {
    const before = form([['number', '12']])
    expect(countChangedFields(before, form([['number', '12']]))).toBe(0)
  })
})

describe('formFingerprint', () => {
  it('is the same for the same entries, and differs when a value changes', () => {
    expect(formFingerprint(form([['title', 'A']]))).toBe(formFingerprint(form([['title', 'A']])))
    expect(formFingerprint(form([['title', 'A']]))).not.toBe(formFingerprint(form([['title', 'B']])))
  })

  it('tells a picked file from no file, and one file from another', () => {
    const none = new FormData()
    none.append('file', new File([], ''))
    const picked = new FormData()
    picked.append('file', new File(['%PDF'], 'programme.pdf', { type: 'application/pdf', lastModified: 1 }))
    const other = new FormData()
    other.append('file', new File(['%PDF-1'], 'programme.pdf', { type: 'application/pdf', lastModified: 2 }))
    expect(formFingerprint(none)).not.toBe(formFingerprint(picked))
    expect(formFingerprint(picked)).not.toBe(formFingerprint(other))
  })
})
