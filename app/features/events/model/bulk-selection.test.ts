import { describe, expect, it } from 'vitest'

import { bulkSelection } from './bulk-selection'
import type { ProgrammeRowData, ScheduleChip } from './programme-list.type'

const chip = (id: number, published: boolean, mayPublish: boolean): ScheduleChip => ({
  id,
  name: null,
  kind: 'duty',
  published,
  total: 2,
  filled: 2,
  absent: 0,
  holder: null,
  mayPublish,
})

const row = (id: number, schedules: ScheduleChip[], overrides: Partial<ProgrammeRowData> = {}): ProgrammeRowData => ({
  id,
  name: `Réunion ${id}`,
  startDate: '2027-03-14T09:00:00Z',
  endDate: '2027-03-14T10:45:00Z',
  allDay: false,
  kind: null,
  repeated: false,
  schedules,
  canAddSchedule: false,
  toPrepare: false,
  over: false,
  awaitingProgramme: false,
  canEdit: false,
  canDelete: false,
  canRelease: false,
  canUnrelease: false,
  printsSlips: false,
  workbook: null,
  ...overrides,
})

describe('what a selection of the events list holds', () => {
  it('counts the drafts the reader sees, and those they may publish', () => {
    const selection = bulkSelection([
      row(1, [chip(11, false, true), chip(12, false, false)], { canRelease: true }),
      row(2, [chip(21, false, true), chip(22, true, true)], { canRelease: true }),
    ])

    expect({ drafts: selection.drafts, yours: selection.yours }).toEqual({ drafts: 3, yours: 2 })
    expect(selection.mayPublish).toBe(true)
  })

  // As the event page offers « Tout publier » (publishActionsFor): never for an empty schedule, nor a programme still
  // to give, which publishing would refuse.
  it('offers « Publier… » only with something publishing would take: a draft of theirs, or an event as a whole', () => {
    expect(bulkSelection([row(1, [chip(11, false, false), chip(12, true, true)])]).mayPublish).toBe(false)
    const empty = { ...chip(13, false, true), total: 0, filled: 0 }
    expect(bulkSelection([row(1, [empty], { canRelease: false })])).toMatchObject({ mayPublish: false, yours: 0 })
    expect(
      bulkSelection([row(1, [chip(11, false, true)], { canRelease: true, awaitingProgramme: true })]).mayPublish,
    ).toBe(false)
    // An event holding no schedule has nothing to publish: it is never offered.
    expect(bulkSelection([row(2, [], { canRelease: false })]).mayPublish).toBe(false)
  })

  it('withdraws the published schedules of the reader’s, and names the others left published', () => {
    const selection = bulkSelection([
      row(1, [chip(11, true, true), chip(12, true, false), chip(13, false, true)]),
      // An event holding no schedule has nothing to withdraw, whatever its publish action said.
      row(2, [], { canUnrelease: true }),
    ])

    expect(selection.withdraw.yours.map(each => each.chip.id)).toEqual([11])
    expect(selection.withdraw.others.map(each => each.chip.id)).toEqual([12])
    expect(selection.mayWithdraw).toBe(true)
    expect(bulkSelection([row(1, [chip(12, true, false)])]).mayWithdraw).toBe(false)
  })

  it('announces what « Retirer… » withdraws, by schedule', () => {
    const selection = bulkSelection([row(1, [chip(11, true, true)]), row(2, [], { canUnrelease: true })])

    expect(selection.withdraw.payload).toEqual({ ids: [1], announced: { scheduleIds: [11] } })
  })
})
