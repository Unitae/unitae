import { describe, expect, it } from 'vitest'
import { fitProgrammeSheet, programmeColumns } from './programme-fit'
import { programmeUnits } from './programme-sheet'
import type { ProgrammeSheetEvent, ProgrammeSheetPart } from './programme-sheet.type'
import type { TextMeasurer } from './sheet-text'

// Widths of a fixed-width stand-in font, as the sheet measures with the real one.
const measurer: TextMeasurer = {
  width: (text, weight) => text.length * (weight === 'bold' ? 0.58 : 0.5),
  baseline: 0.935,
}

function part(id: number, overrides: Partial<ProgrammeSheetPart> = {}): ProgrammeSheetPart {
  return {
    id,
    name: 'Discours',
    section: 'Vie chrétienne',
    track: '',
    order: id,
    topic: `Sujet de la partie ${id}`,
    durationMin: 10,
    assignee: { firstname: 'Jean', lastname: 'Dupont', anonymizedAt: null },
    assistant: null,
    externalSpeaker: null,
    ...overrides,
  }
}

function meeting(day: number, parts: ProgrammeSheetPart[]): ProgrammeSheetEvent {
  return {
    name: 'Vie et ministère',
    startDate: new Date(`2026-10-${String(day).padStart(2, '0')}T19:00:00Z`),
    templateId: 1,
    template: { name: 'Vie et ministère' },
    eventParts: parts,
    eventServiceParts: [{ name: 'Accueil', assignee: null }],
  }
}

function programmeOf(meetings: ProgrammeSheetEvent[]) {
  return programmeUnits(meetings, new Map(), 'date')
}

const planFor = (units: ReturnType<typeof programmeOf>, attendanceText: string | null = null) =>
  fitProgrammeSheet({ units, attendanceText, timezone: 'Europe/Paris', measurer })

describe('fitProgrammeSheet', () => {
  it('prints a programme of a few parts at 12pt, on one page', () => {
    const units = programmeOf([meeting(4, [part(1), part(2), part(3)]), meeting(11, [part(4), part(5), part(6)])])

    const plan = planFor(units, 'Attendance this week')

    expect(plan.size).toBe(12)
    expect(plan.pages).toBe(1)
    expect(plan.fits).toBe(true)
  })

  it('steps the text down for a long programme, and keeps every meeting inside the page', () => {
    const units = programmeOf(
      Array.from({ length: 9 }, (_, index) =>
        meeting(
          index + 1,
          Array.from({ length: 14 }, (_, row) =>
            part(index * 100 + row, { topic: `Une partie plus longue qui occupe davantage de place ${row}` }),
          ),
        ),
      ),
    )

    const plan = planFor(units)

    expect(plan.size).toBeLessThan(12)
    expect(plan.size).toBeGreaterThanOrEqual(9)
    expect(plan.fits).toBe(true)
    expect(plan.keepWhole.every(Boolean)).toBe(true)
  })

  it('lets a meeting taller than a page flow rather than keep it whole', () => {
    const units = programmeOf([
      meeting(
        1,
        Array.from({ length: 220 }, (_, row) => part(row)),
      ),
    ])

    const plan = planFor(units)

    expect(plan.fits).toBe(false)
    expect(plan.keepWhole).toEqual([false])
    expect(plan.size).toBe(9)
  })
})

describe('programmeColumns', () => {
  it('leaves out the duration column when no part of the sheet has a duration', () => {
    const units = programmeOf([meeting(4, [part(1, { durationMin: null }), part(2, { durationMin: null })])])

    expect(programmeColumns(units, 10, measurer).duration).toBe(0)
  })

  it('sizes the duration column to the longest duration, and the assignee column to the widest name', () => {
    const units = programmeOf([meeting(4, [part(1, { durationMin: 5 }), part(2, { durationMin: 30 })])])

    const columns = programmeColumns(units, 10, measurer)

    expect(columns.duration).toBeGreaterThan(0)
    expect(columns.who).toBeGreaterThan(0)
    expect(columns.who).toBeLessThanOrEqual(0.42 * 595.28)
  })
})
