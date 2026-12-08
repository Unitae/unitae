import { describe, expect, it } from 'vitest'
import { isEventFormat, readEventFormat } from './event-format.type'

describe('readEventFormat', () => {
  it('reads a format the form sends, as the enum member', () => {
    expect(readEventFormat('OnSite')).toBe('OnSite')
    expect(readEventFormat('Hybrid')).toBe('Hybrid')
    expect(readEventFormat('Remote')).toBe('Remote')
  })

  it('reads « Non précisé » and a value no format has as null', () => {
    expect(readEventFormat('__none__')).toBeNull()
    expect(readEventFormat('hybrid')).toBeNull()
    expect(readEventFormat('')).toBeNull()
  })

  it('reads a field the form did not send as undefined, which keeps the stored format', () => {
    expect(readEventFormat(null)).toBeUndefined()
    expect(readEventFormat(undefined)).toBeUndefined()
  })

  it('tells the enum members apart from anything else', () => {
    expect(isEventFormat('Remote')).toBe(true)
    expect(isEventFormat('remote')).toBe(false)
  })
})
