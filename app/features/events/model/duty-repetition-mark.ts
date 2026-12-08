import { dutyHolderValue } from '~/features/events/model/duty-holder'
import type { ResolvedAssignees } from '~/features/events/model/rule-values'

/** The holder a repetition gives a duty, as the duty's picker values it, and how « revenir à … » reads it. */
export interface DutyRepetitionMark {
  /** `dutyHolderValue` of the holder: '' for nobody. */
  value: string
  /** The holder's name, its text, or '' for nobody (or one no longer in the congregation). */
  label: string
}

/**
 * What the repetition holds for one of its duties, by template item id. `people` and `groups` give the labels of the
 * holders the event may still name; one who has gone reads as '' and is still the holder the repetition names.
 */
export function dutyRepetitionMark(
  templateItemId: number,
  assignees: ResolvedAssignees,
  people: ReadonlyMap<number, string>,
  groups: ReadonlyMap<number, string>,
): DutyRepetitionMark {
  const holder = assignees[templateItemId]
  if (holder == null) return { value: '', label: '' }
  const value = dutyHolderValue(holder)
  switch (holder.kind) {
    case 'person':
      return { value, label: people.get(holder.id) ?? '' }
    case 'group':
      return { value, label: groups.get(holder.id) ?? '' }
    case 'text':
      return { value, label: holder.text }
  }
}
