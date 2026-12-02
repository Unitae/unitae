import type { RepetitionChange, RepetitionGroup, RepetitionRow } from '~/features/events/model/repetitions.type'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'

/**
 * The page's groups narrowed to the kinds chosen (none chosen: every kind) and to the search: a repetition matches by
 * its own name, every repetition of a kind by the kind's name, ignoring case and accents. A kind left with no row goes.
 */
export function filterRepetitionGroups(
  groups: readonly RepetitionGroup[],
  filter: { query: string; kinds: readonly number[] },
): RepetitionGroup[] {
  const query = stripDiacritics(filter.query.trim())
  const matches = (text: string | null) => text != null && stripDiacritics(text).includes(query)
  return groups
    .filter(group => filter.kinds.length === 0 || filter.kinds.includes(group.kind.id))
    .map(group =>
      query === '' || matches(group.kind.name)
        ? group
        : { ...group, rows: group.rows.filter(row => matches(row.name)) },
    )
    .filter(group => group.rows.length > 0)
}

/** What a change to come alters on its row (D56: « 10:00 à partir du 2 déc. »): each part null when it stays. */
export function changeParts(
  row: Pick<RepetitionRow, 'weekDay' | 'startTime' | 'endTime' | 'name'>,
  next: RepetitionChange,
): { weekDay: number | null; hours: { start: string; end: string } | null; name: string | null } {
  return {
    weekDay: next.weekDay === row.weekDay ? null : next.weekDay,
    hours:
      next.startTime === row.startTime && next.endTime === row.endTime
        ? null
        : { start: next.startTime, end: next.endTime },
    name: next.name === row.name ? null : next.name,
  }
}
