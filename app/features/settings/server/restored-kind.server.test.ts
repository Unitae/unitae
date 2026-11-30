import { beforeEach, describe, expect, it, vi } from 'vitest'

const warn = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn() }) }))

const { restoredLength } = await import('./restored-kind.server')

// The type's length an archive restores (2.32, D14, D23), by Réglages' rules. Its responsible is covered through
// importEventTemplates (import-event-templates.server.test.ts).

const kind = (record: object = {}) => ({ id: 5, key: 'cleaning', ...record })

beforeEach(() => {
  warn.mockReset()
})

describe('restoredLength', () => {
  it('leaves a type alone for an archive that predates it', () => {
    expect(restoredLength(kind(), 'none')).toEqual({})
    expect(restoredLength(kind(), 'none', { wholeDays: true, durationDays: 7 })).toEqual({})
    expect(warn).not.toHaveBeenCalled()
  })

  // An older archive may count a type that lasts several days here (D23): it comes back as one day, and says so.
  it('brings an existing several-day type back to one day when an older archive counts it', () => {
    expect(restoredLength(kind(), 'midweek', { wholeDays: true, durationDays: 7 })).toEqual({ durationDays: 1 })
    expect(restoredLength(kind(), 'midweek', { wholeDays: false, durationDays: 1 })).toEqual({})
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('restores a moment as one day, and whole days within 1 to 31, logging what it clamps', () => {
    expect(restoredLength(kind({ wholeDays: false, durationDays: 4 }), 'none')).toEqual({
      wholeDays: false,
      durationDays: 1,
    })
    expect(restoredLength(kind({ wholeDays: true, durationDays: 7 }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 7,
    })
    expect(warn).not.toHaveBeenCalled()
    expect(restoredLength(kind({ wholeDays: true, durationDays: 90 }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 31,
    })
    expect(restoredLength(kind({ wholeDays: true, durationDays: 0 }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 1,
    })
    expect(restoredLength(kind({ wholeDays: true, durationDays: 'seven' }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 1,
    })
    expect(warn).toHaveBeenCalledTimes(3)
  })

  // An older archive says nothing of the length, but gives the type a weekday: it then fits in its week.
  it('brings an existing type of more than 7 days to 7 when an older archive gives it a weekday, and logs it', () => {
    const long = { wholeDays: true, durationDays: 10 }
    expect(restoredLength(kind({ weekDay: 2 }), 'none', long)).toEqual({ durationDays: 7 })
    expect(restoredLength(kind({ weekDay: null }), 'none', long)).toEqual({})
    expect(restoredLength(kind({ weekDay: 2 }), 'none', { wholeDays: true, durationDays: 7 })).toEqual({})
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('brings a weekly type back to 7 days at most, and logs it', () => {
    expect(restoredLength(kind({ weekDay: 1, wholeDays: true, durationDays: 10 }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 7,
    })
    expect(restoredLength(kind({ weekDay: null, wholeDays: true, durationDays: 10 }), 'none')).toEqual({
      wholeDays: true,
      durationDays: 10,
    })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('brings a counted type back as one day (D23), and logs it', () => {
    expect(restoredLength(kind({ wholeDays: true, durationDays: 3 }), 'midweek')).toEqual({
      wholeDays: true,
      durationDays: 1,
    })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('leaves a built-in type its own length, logging an archive that names one', () => {
    expect(restoredLength(kind({ key: 'freeform', wholeDays: true, durationDays: 3 }), 'none')).toEqual({})
    expect(restoredLength(kind({ key: 'freeform' }), 'none')).toEqual({})
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
