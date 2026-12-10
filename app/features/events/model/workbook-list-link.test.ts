import { describe, expect, it } from 'vitest'

import { workbookListLinkOf } from './workbook-list-link'

const ready = {
  midweek: true,
  covered: true,
  proposesWorkbook: false,
  programme: { filled: false, mayChange: true },
}

describe('workbookListLinkOf', () => {
  it('offers the fill link when every condition holds', () => {
    expect(workbookListLinkOf(ready)).toBe('fill')
  })

  it('offers nothing for an event that is not a midweek meeting', () => {
    expect(workbookListLinkOf({ ...ready, midweek: false })).toBe('none')
  })

  it('offers nothing when no kept workbook covers the meeting week', () => {
    expect(workbookListLinkOf({ ...ready, covered: false })).toBe('none')
  })

  it('offers nothing when the meeting has no programme schedule', () => {
    expect(workbookListLinkOf({ ...ready, programme: null })).toBe('none')
  })

  it('offers nothing once the programme has been filled from the workbook', () => {
    expect(workbookListLinkOf({ ...ready, programme: { filled: true, mayChange: true } })).toBe('none')
  })

  it('offers nothing to a reader who may not fill the programme', () => {
    expect(workbookListLinkOf({ ...ready, programme: { filled: false, mayChange: false } })).toBe('none')
  })

  it('asks to validate the workbook, always visible, when the type proposes it', () => {
    expect(workbookListLinkOf({ ...ready, proposesWorkbook: true })).toBe('validate')
  })

  it('offers nothing when the type proposes it but the programme is filled', () => {
    expect(workbookListLinkOf({ ...ready, proposesWorkbook: true, programme: { filled: true, mayChange: true } })).toBe(
      'none',
    )
  })

  it('ignores a proposal on a type that is not midweek', () => {
    expect(workbookListLinkOf({ ...ready, midweek: false, proposesWorkbook: true })).toBe('none')
  })
})
