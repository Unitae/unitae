import { describe, expect, it } from 'vitest'
import { displayedLines } from '~/features/display-board/ui/dynamic/week-agenda-text'

describe('displayedLines', () => {
  it('drops a displayed value that repeats the format word, whatever its case and accents', () => {
    expect(displayedLines(['Visioconférence', 'Salle des Tilleuls'], 'remote')).toEqual(['Salle des Tilleuls'])
    expect(displayedLines(['visioconference'], 'remote')).toEqual([])
    expect(displayedLines(['SUR PLACE', 'Salle'], 'on-site')).toEqual(['Salle'])
  })

  it('keeps every value when there is no format, or the value differs from the word', () => {
    expect(displayedLines(['Visioconférence'], null)).toEqual(['Visioconférence'])
    expect(displayedLines(['Salle des Tilleuls'], 'hybrid')).toEqual(['Salle des Tilleuls'])
  })
})
