import { describe, expect, it } from 'vitest'
import { scheduleRefusal } from './event-status.policy'

describe('scheduleRefusal, what publishing a schedule refuses (shared by publishing and its preview)', () => {
  const midweek = {
    key: 'midweek',
    scheduleTemplates: [{ scheduleTemplate: { _count: { parts: 12, serviceParts: 5 } } }],
  }
  const item = (hasConflict = false) => ({ hasConflict })

  it('lets through a schedule with items and nobody away, filled or not', () => {
    expect(scheduleRefusal({ kind: 'programme', items: [item()], fromTemplate: true }, midweek)).toBeNull()
    expect(scheduleRefusal({ kind: 'duty', items: [item(), item()], fromTemplate: true }, midweek)).toBeNull()
  })

  it('holds back a programme still to give, before anything else', () => {
    expect(scheduleRefusal({ kind: 'programme', items: [], fromTemplate: true }, midweek)).toBe('awaiting')
  })

  it('holds back an empty schedule: no schedule is published empty', () => {
    expect(scheduleRefusal({ kind: 'duty', items: [], fromTemplate: true }, midweek)).toBe('empty')
    // Added by hand, a programme has no template's parts to wait for: it is empty, not awaiting.
    expect(scheduleRefusal({ kind: 'programme', items: [], fromTemplate: false }, midweek)).toBe('empty')
  })

  it('holds back a schedule where someone assigned is away that day', () => {
    expect(scheduleRefusal({ kind: 'duty', items: [item(), item(true)], fromTemplate: true }, midweek)).toBe(
      'conflicts',
    )
  })
})
