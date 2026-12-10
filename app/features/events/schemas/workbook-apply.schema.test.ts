import { describe, expect, it } from 'vitest'
import { parseWorkbookDecisions } from './workbook-apply.schema'

// The decisions posted with « Valider les changements », read at the boundary.

describe('parseWorkbookDecisions', () => {
  it('reads what the page sends, with the fingerprint of the proposal it answers', () => {
    const raw = JSON.stringify({ keep: [4], place: { 'part-2': 17, 'part-5': null }, fingerprint: '[["fill",1]]' })
    expect(parseWorkbookDecisions(raw)).toEqual({
      ok: true,
      value: { keep: [4], place: { 'part-2': 17, 'part-5': null }, fingerprint: '[["fill",1]]' },
    })
  })

  it('takes nothing kept and nothing placed when those are left out', () => {
    expect(parseWorkbookDecisions('{"fingerprint":"fp"}')).toEqual({
      ok: true,
      value: { keep: [], place: {}, fingerprint: 'fp' },
    })
  })

  it('refuses a decision without its fingerprint: nothing to check it against', () => {
    expect(parseWorkbookDecisions('{"keep":[4],"place":{}}').ok).toBe(false)
    expect(parseWorkbookDecisions('{"fingerprint":""}').ok).toBe(false)
  })

  it('refuses what is missing, not JSON, or not the shape', () => {
    expect(parseWorkbookDecisions(null).ok).toBe(false)
    expect(parseWorkbookDecisions('not JSON').ok).toBe(false)
    expect(parseWorkbookDecisions('{"keep": [0], "fingerprint": "fp"}').ok).toBe(false)
    expect(parseWorkbookDecisions('{"place": {"gems-1": 3}, "fingerprint": "fp"}').ok).toBe(false)
    expect(parseWorkbookDecisions('{"place": {"part-2": -3}, "fingerprint": "fp"}').ok).toBe(false)
  })
})
