import { describe, expect, it } from 'vitest'
import { nextOrdinalName } from './workbook-proposal'

// The part an added copy takes its name from: the next ordinal part, in each edition's own words.

describe('nextOrdinalName', () => {
  it('counts the French, English and Portuguese ordinals the seeds name the parts with', () => {
    expect(nextOrdinalName('3e partie')).toBe('4e partie')
    expect(nextOrdinalName('1re partie')).toBe('2e partie')
    expect(nextOrdinalName('3rd part')).toBe('4th part')
    expect(nextOrdinalName('1st part')).toBe('2nd part')
    expect(nextOrdinalName('2nd part')).toBe('3rd part')
    expect(nextOrdinalName('3.ª parte')).toBe('4.ª parte')
  })

  it('takes the English teens as « th » and the other endings by their last digit', () => {
    expect(nextOrdinalName('10th part')).toBe('11th part')
    expect(nextOrdinalName('11th part')).toBe('12th part')
    expect(nextOrdinalName('12th part')).toBe('13th part')
    expect(nextOrdinalName('21st part')).toBe('22nd part')
    expect(nextOrdinalName('22nd part')).toBe('23rd part')
  })

  it('keeps a name that is no ordinal part as it is', () => {
    expect(nextOrdinalName('Discours')).toBeNull()
    expect(nextOrdinalName('Lecture de la Bible')).toBeNull()
  })
})
