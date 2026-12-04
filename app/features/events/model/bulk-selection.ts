import type { ProgrammeRowData, ScheduleChip } from './programme-list.type'

/** A schedule of a selected event, with its event. */
export interface SelectedSchedule {
  row: ProgrammeRowData
  chip: ScheduleChip
}

/**
 * What a selection of the events list holds, read from the schedules the reader sees (user, 2026-12-04): the drafts,
 * and those they may publish; « Publier… » only with something publishing would take, « Retirer… » only with
 * something theirs to withdraw, which it announces by schedule, and by event for one holding none (D42, D46).
 */
export function bulkSelection(rows: readonly ProgrammeRowData[]) {
  const seen = rows.flatMap(row => row.schedules.map(chip => ({ row, chip })))
  const drafts = seen.filter(({ chip }) => !chip.published)
  // An empty schedule is never published (nor a programme still to give, which is empty too).
  const yours = drafts.filter(({ chip }) => chip.mayPublish && chip.total > 0)
  const published = seen.filter(({ chip }) => chip.published)
  const withdrawYours = published.filter(({ chip }) => chip.mayPublish)
  const withdrawWhole = rows.filter(row => row.schedules.length === 0 && row.canUnrelease)
  const withdrawIds = [...new Set([...withdrawYours.map(({ row }) => row.id), ...withdrawWhole.map(row => row.id)])]
  return {
    drafts: drafts.length,
    yours: yours.length,
    // As the event page offers « Tout publier » (publishActionsFor): a draft of theirs publishing would take, or an
    // event holding none to publish as a whole; never a meeting still waiting for its programme.
    mayPublish: rows.some(row => row.canRelease && !row.awaitingProgramme),
    mayWithdraw: withdrawYours.length > 0 || withdrawWhole.length > 0,
    withdraw: {
      yours: withdrawYours,
      others: published.filter(({ chip }) => !chip.mayPublish),
      whole: withdrawWhole,
      payload: {
        ids: withdrawIds,
        announced: {
          scheduleIds: withdrawYours.map(({ chip }) => chip.id),
          wholeIds: withdrawWhole.map(row => row.id),
        },
      },
    },
  }
}
