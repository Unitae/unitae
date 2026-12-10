import { describe, expect, it } from 'vitest'
import { parseWorkbookDecisions } from './workbook-apply.schema'

// The decisions posted with « Valider les changements », read at the boundary.

describe('parseWorkbookDecisions', () => {
  it('reads what the page sends, with the fingerprint when it sends one', () => {
    const raw = JSON.stringify({ keep: [4], place: { 'part-2': 17, 'part-5': null }, fingerprint: '{"removes":[]}' })
    expect(parseWorkbookDecisions(raw)).toEqual({
      ok: true,
      value: { keep: [4], place: { 'part-2': 17, 'part-5': null }, fingerprint: '{"removes":[]}' },
    })
  })

  it('takes nothing kept and nothing placed when those are left out', () => {
    expect(parseWorkbookDecisions('{}')).toEqual({ ok: true, value: { keep: [], place: {} } })
  })

  it('refuses what is missing, not JSON, or not the shape', () => {
    expect(parseWorkbookDecisions(null).ok).toBe(false)
    expect(parseWorkbookDecisions('pas du JSON').ok).toBe(false)
    expect(parseWorkbookDecisions('{"keep": [0]}').ok).toBe(false)
    expect(parseWorkbookDecisions('{"place": {"gems-1": 3}}').ok).toBe(false)
    expect(parseWorkbookDecisions('{"place": {"part-2": -3}}').ok).toBe(false)
  })
})
