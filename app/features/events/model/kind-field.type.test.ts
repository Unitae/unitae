import { describe, expect, it } from 'vitest'
import { checkTextAnswer, cleanOptions, isLocalDay, isWebLink, normalisedLine } from './kind-field.type'

describe('normalisedLine', () => {
  it('trims, collapses every run of spaces (a no-break one too) and drops invisible characters', () => {
    expect(normalisedLine('  Salle  du\tRoyaume​ ')).toBe('Salle du Royaume')
  })
})

describe('cleanOptions', () => {
  it('normalises each option, drops blanks, de-duplicates after normalising, leaving the length to the setters', () => {
    expect(cleanOptions([' Hybride', 'Hybride ', '', 'Sur  place', 'x'.repeat(250)])).toEqual([
      'Hybride',
      'Sur place',
      'x'.repeat(250),
    ])
  })
})

describe('checkTextAnswer', () => {
  it('keeps a long text’s lines, collapses a short one, and clears a blank answer', () => {
    expect(checkTextAnswer('longText', [], ' Clés\nchez Paul ')).toEqual({ ok: true, value: 'Clés\nchez Paul' })
    expect(checkTextAnswer('text', [], ' Salle  A ')).toEqual({ ok: true, value: 'Salle A' })
    expect(checkTextAnswer('text', [], '   ')).toEqual({ ok: true, value: null })
  })

  it('says why an answer does not fit its question', () => {
    expect(checkTextAnswer('text', [], 'x'.repeat(501))).toEqual({ ok: false, reason: 'long' })
    expect(checkTextAnswer('link', [], 'javascript:alert(1)')).toEqual({ ok: false, reason: 'link' })
    expect(checkTextAnswer('link', [], 'https://zoom.us/j/1')).toEqual({ ok: true, value: 'https://zoom.us/j/1' })
    expect(checkTextAnswer('choice', ['Hybride'], 'Visio')).toEqual({ ok: false, reason: 'choice' })
    expect(checkTextAnswer('choice', ['Hybride'], ' Hybride ')).toEqual({ ok: true, value: 'Hybride' })
    expect(checkTextAnswer('date', [], '2027-02-30')).toEqual({ ok: false, reason: 'date' })
    expect(checkTextAnswer('date', [], '2027-02-28')).toEqual({ ok: true, value: '2027-02-28' })
  })
})

describe('isLocalDay', () => {
  it('takes a real day only', () => {
    expect(isLocalDay('2028-02-29')).toBe(true)
    expect(isLocalDay('2027-02-29')).toBe(false)
    expect(isLocalDay('demain')).toBe(false)
    expect(isLocalDay('2027-13-01')).toBe(false)
  })
})

describe('isWebLink', () => {
  it('takes http and https only', () => {
    expect(isWebLink('http://a.b/c')).toBe(true)
    expect(isWebLink('HTTPS://a.b')).toBe(true)
    for (const other of ['ftp://a.b', 'mailto:a@b.c', 'data:text/html,x', 'https://a b', '//a.b']) {
      expect(isWebLink(other)).toBe(false)
    }
  })
})
