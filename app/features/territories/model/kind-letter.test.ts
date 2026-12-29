import { describe, expect, it } from 'vitest'
import { freeKindLetter, KIND_LETTER } from './kind-letter'

describe('KIND_LETTER', () => {
  it.each(['D', 'HT'])('takes %s', letter => expect(letter).toMatch(KIND_LETTER))
  it.each(['', 'd', 'É', 'ABC', 'A1', 'A ', '1'])('refuses « %s »', letter => expect(letter).not.toMatch(KIND_LETTER))
})

describe('freeKindLetter', () => {
  const taken = (...letters: string[]) => new Set(letters)

  it('keeps the letter nobody has', () => {
    expect(freeKindLetter('H', taken('D', 'P', 'C'), 'Hôtels')).toBe('H')
    expect(freeKindLetter('HT', taken('H'), 'Hôtels')).toBe('HT')
  })

  it('adds the next letter of the name that is free, whatever its accents', () => {
    expect(freeKindLetter('H', taken('H'), 'Hôtels')).toBe('HO')
    expect(freeKindLetter('H', taken('H', 'HO'), 'Hôtels')).toBe('HT')
    expect(freeKindLetter('E', taken('E'), 'Écoles')).toBe('EC')
  })

  it('passes over what is not a letter, then goes through the alphabet', () => {
    expect(freeKindLetter('Z', taken('Z'), 'Z 2-é')).toBe('ZE')
    expect(freeKindLetter('Z', taken('Z', 'ZE'), 'Z 2-é')).toBe('ZA')
    expect(freeKindLetter('Z', taken('Z', 'ZA'))).toBe('ZB')
  })

  it('starts from the first of two letters', () => {
    expect(freeKindLetter('HT', taken('HT'), 'Hôtels')).toBe('HO')
  })

  it('has nothing to give once the 27 are taken', () => {
    const all = ['H', ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(second => `H${second}`)]
    expect(freeKindLetter('H', new Set(all), 'Hôtels')).toBeNull()
  })
})
