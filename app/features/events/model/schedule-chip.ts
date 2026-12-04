import type { ScheduleChip } from './programme-list.type'

/** A status mark's tone, as @unitae/ui's Status draws it. */
type Tone = 'success' | 'warning' | 'danger' | 'neutral'

/** What a schedule's chip says after its name. */
export type ChipState =
  | 'absent'
  | 'published'
  | 'holder'
  | 'published-count'
  | 'empty'
  | 'open'
  | 'count'
  | 'to-publish'

/**
 * A schedule's chip on the events list (TourB-Liste): someone absent above all, a warning on a draft and danger once
 * published (the settled rule); published, or its one slot's holder; a draft says what is left — empty, to fill,
 * « 5 sur 7 », or ready to publish. Nothing started is neutral, under way a warning.
 */
export function chipStatus(chip: ScheduleChip): { tone: Tone; state: ChipState } {
  if (chip.absent > 0) return { tone: chip.published ? 'danger' : 'warning', state: 'absent' }
  if (chip.published) {
    if (chip.filled < chip.total) return { tone: 'warning', state: 'published-count' }
    return { tone: 'success', state: chip.holder == null ? 'published' : 'holder' }
  }
  if (chip.total === 0) return { tone: 'neutral', state: 'empty' }
  if (chip.filled === 0) return { tone: 'neutral', state: chip.total === 1 ? 'open' : 'count' }
  return { tone: 'warning', state: chip.filled < chip.total ? 'count' : 'to-publish' }
}

/**
 * The types to remember as hidden, from the ones the address shows (none: every type, nothing hidden). A type
 * remembered as hidden that is not offered right now — a private type whose events are not in these weeks — stays so.
 */
export function hiddenTypes(kindIds: readonly number[], shown: readonly string[], remembered: unknown): number[] {
  if (shown.length === 0) return []
  const kept = Array.isArray(remembered)
    ? remembered.filter((id): id is number => typeof id === 'number' && !kindIds.includes(id))
    : []
  return [...kept, ...kindIds.filter(id => !shown.includes(String(id)))]
}

/**
 * The types to show from the ones remembered as hidden, or null to filter nothing: none hidden, all of them, or a
 * memory that does not read. A type created since shows (D66: each person's filter remembered, every kind by default).
 */
export function shownTypes(kindIds: readonly number[], hidden: unknown): string[] | null {
  if (!Array.isArray(hidden)) return null
  const shown = kindIds.filter(id => !hidden.includes(id))
  return shown.length === 0 || shown.length === kindIds.length ? null : shown.map(String)
}
