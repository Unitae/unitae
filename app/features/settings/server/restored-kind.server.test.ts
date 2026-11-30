import { describe, expect, it } from 'vitest'
import { restoredLength } from './restored-kind.server'

// The type's length an archive restores (2.27, D14, D23), by Réglages' rules. Its responsible is covered through
// importEventTemplates (import-event-templates.server.test.ts).

describe('restoredLength', () => {
  it('leaves a type alone for an archive that predates it', () => {
    expect(restoredLength({}, 'none')).toEqual({})
  })

  it('restores a moment as one day, and whole days within 1 to 31', () => {
    expect(restoredLength({ wholeDays: false, durationDays: 4 }, 'none')).toEqual({ wholeDays: false, durationDays: 1 })
    expect(restoredLength({ wholeDays: true, durationDays: 7 }, 'none')).toEqual({ wholeDays: true, durationDays: 7 })
    expect(restoredLength({ wholeDays: true, durationDays: 90 }, 'none')).toEqual({ wholeDays: true, durationDays: 31 })
    expect(restoredLength({ wholeDays: true, durationDays: 0 }, 'none')).toEqual({ wholeDays: true, durationDays: 1 })
  })

  it('brings a counted type back as one day (D23)', () => {
    expect(restoredLength({ wholeDays: true, durationDays: 3 }, 'midweek')).toEqual({
      wholeDays: true,
      durationDays: 1,
    })
  })
})
