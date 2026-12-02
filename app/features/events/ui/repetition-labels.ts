import { dayLabelShort, dayNameInSentence } from '~/features/events/model/day-label'
import { changeParts } from '~/features/events/model/repetitions'
import type { RepetitionGroup, RepetitionRow } from '~/features/events/model/repetitions.type'
import * as m from '~/i18n/paraglide/messages'
import { shortDay } from '~/shared/utils/format-day'

/** What the labels read of a kind: whether its events last whole days, and how many. */
type Kind = Pick<RepetitionGroup['kind'], 'wholeDays' | 'durationDays'>

/** When a repetition's events take place, on its row: « Mer. 9:30 – 11:00 », or « Lun. · 7 jours » for whole days. */
export function repetitionWhen(row: Pick<RepetitionRow, 'weekDay' | 'startTime' | 'endTime'>, kind: Kind): string {
  if (kind.wholeDays) return `${dayLabelShort(row.weekDay)} · ${m.events_kind_days({ count: kind.durationDays })}`
  return m.repetitions_when({ day: dayLabelShort(row.weekDay), start: row.startTime, end: row.endTime })
}

/** The side panel's title: « Chaque mercredi, 9:30 – 11:00 ». */
export function repetitionTitle(row: RepetitionRow, kind: Kind): string {
  const day = dayNameInSentence(row.weekDay)
  if (kind.wholeDays)
    return m.repetitions_panel_title_days({ day, days: m.events_kind_days({ count: kind.durationDays }) })
  return m.repetitions_panel_title({ day, start: row.startTime, end: row.endTime })
}

/** What its change to come alters, in a few words: « Jeu. 10:00 – 11:30 · « Salle du Royaume » ». */
export function changeWhat(row: RepetitionRow): string {
  if (row.next == null) return ''
  const parts = changeParts(row, row.next)
  const words: string[] = []
  if (parts.weekDay != null) words.push(dayLabelShort(parts.weekDay))
  if (parts.hours != null) words.push(`${parts.hours.start} – ${parts.hours.end}`)
  if (parts.name != null) words.push(`« ${parts.name} »`)
  return words.join(' · ')
}

/** The chip on its row: « 10:00 – 11:30 à partir du 9 déc. » (D56). */
export function changeChip(row: RepetitionRow, today: string): string | null {
  if (row.next == null) return null
  const what = changeWhat(row)
  const day = shortDay(row.next.validFrom, today)
  return what === '' ? m.repetitions_starts({ day }) : m.repetitions_change({ what, day })
}

/** Under its name on the row: when it starts if later, when it ended, else nothing. */
export function validityNote(row: RepetitionRow, today: string): string | null {
  if (row.ended && row.validUntil != null) return m.repetitions_ended({ day: shortDay(row.validUntil, today) })
  if (row.validFrom > today) return m.repetitions_starts({ day: shortDay(row.validFrom, today) })
  return null
}
