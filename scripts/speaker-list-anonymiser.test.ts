import { describe, expect, it } from 'vitest'
import { createAnonymiser, findLeaks } from './speaker-list-anonymiser'

const REAL_NAME = /Paul|LEROY/
const FAKE_MOBILE = /^06 \d{2} \d{2} \d{2} \d{2}$/
const FAKE_JWPUB = /^[a-z]+\d+@jwpub\.org$/
const FAKE_DOMAIN = /@exemple\.fr$/
const FAKE_POSTCODE = /^35 rue X \d{5}$/
const NON_DIGITS = /\D/g
const FRAGMENT = /\d\.\d{2}\.\d{2}\.\d{2}\.\d{2}$/

describe('createAnonymiser', () => {
  it('replaces names and places, the same word the same way in any case, and keeps what a list is read by', () => {
    const anonymiser = createAnonymiser('salt')

    const head = anonymiser.text('Coordinateur du programme des discours publics : Paul LEROY')
    const row = anonymiser.text('LEROY Paul   Discours n° 12 - 54')

    expect(head.startsWith('Coordinateur du programme des discours publics : ')).toBe(true)
    expect(head).not.toMatch(REAL_NAME)
    const [first, last] = head.split(' : ')[1]?.split(' ') ?? []
    expect(row).toBe(`${last} ${first}   Discours n° 12 - 54`)
    expect(last).toBe(last?.toUpperCase())
  })

  it('splits words glued by a case change, so each part is replaced as it is elsewhere', () => {
    const anonymiser = createAnonymiser('salt')

    const signature = anonymiser.text('Michel')
    const glued = anonymiser.text('MichelASSEMBLÉE')

    expect(glued.startsWith(signature)).toBe(true)
    expect(glued.endsWith('ASSEMBLÉE')).toBe(true)
  })

  it('reads a word written letter by letter as that word: a label stays, a name or place is replaced', () => {
    const anonymiser = createAnonymiser('salt')
    anonymiser.text('ASSEMBLÉE DE VERNAY')

    expect(anonymiser.text('D I S C O U R S · O B J E T')).toBe('D I S C O U R S · O B J E T')
    const spelled = anonymiser.text('les frères de V e r n a y q u i sont')
    expect(spelled.startsWith('les frères de ')).toBe(true)
    expect(spelled).not.toContain('V e r n a y')
    expect(findLeaks(spelled, anonymiser.secrets())).toEqual([])
  })

  it('gives a phone new digits in its own format, the same in any spelling, keeping its prefix', () => {
    const anonymiser = createAnonymiser('salt')

    const spaced = anonymiser.text('06 12 34 56 78')
    const dotted = anonymiser.text('06.12.34.56.78')
    const international = anonymiser.text('+33 6 12 34 56 78')

    expect(spaced).toMatch(FAKE_MOBILE)
    expect(spaced).not.toBe('06 12 34 56 78')
    expect(dotted.replace(NON_DIGITS, '')).toBe(spaced.replace(NON_DIGITS, ''))
    expect(international.replace(NON_DIGITS, '')).toBe(`33${spaced.replace(NON_DIGITS, '').slice(1)}`)
  })

  it('replaces a phone missing a digit, written as dotted pairs', () => {
    const anonymiser = createAnonymiser('salt')

    const fragment = anonymiser.text('Henri VALADE   7.11.22.33.02')

    expect(fragment.endsWith('7.11.22.33.02')).toBe(false)
    expect(fragment).toMatch(FRAGMENT)
  })

  it('replaces an e-mail the same way in any case, keeping a mail provider but not a personal domain', () => {
    const anonymiser = createAnonymiser('salt')

    const provider = anonymiser.text('Paul.Leroy@jwpub.org')
    const again = anonymiser.text('paul.leroy@jwpub.org')
    const personal = anonymiser.text('paul@leroy-plomberie.com')

    expect(provider).toMatch(FAKE_JWPUB)
    expect(again).toBe(provider)
    expect(personal).toMatch(FAKE_DOMAIN)
  })

  it('keeps talk numbers, dates and street numbers, and replaces postcodes', () => {
    const anonymiser = createAnonymiser('salt')

    expect(anonymiser.text('5, 7, 194 · le 12 octobre 2026')).toBe('5, 7, 194 · le 12 octobre 2026')
    expect(anonymiser.text('35 rue X 69400')).toMatch(FAKE_POSTCODE)
    expect(anonymiser.text('69400')).not.toBe('69400')
  })

  it('never gives two words the same replacement, and another salt gives other replacements', () => {
    const anonymiser = createAnonymiser('salt')
    const names = ['Martin', 'Bernard', 'Thomas', 'Petit', 'Robert', 'Richard', 'Durand', 'Dubois', 'Moreau', 'Laurent']

    const fakes = names.map(name => anonymiser.text(name))

    expect(new Set(fakes).size).toBe(names.length)
    expect(createAnonymiser('other').text('Martin')).not.toBe(fakes[0])
  })
})

describe('findLeaks', () => {
  it('finds a replaced word, e-mail or phone still readable in a text, whatever its case or spacing', () => {
    const anonymiser = createAnonymiser('salt')
    anonymiser.text('Paul LEROY 06 12 34 56 78 paul.leroy@exemple.fr')

    expect(findLeaks('Bavoro 06 88 88 88 88', anonymiser.secrets())).toEqual([])
    expect(findLeaks('les frères de L e r o y q u i sont', anonymiser.secrets())).toEqual(['leroy'])
    expect(findLeaks('leroy · 0612345678 · PAUL.LEROY@jwpub.org', anonymiser.secrets())).toEqual([
      'paul',
      'leroy',
      'paul.leroy',
      '0612345678',
    ])
  })
})
