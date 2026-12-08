import type { KindField } from '~/features/events/model/kind-field.type'
import { type DraftTurn, draftTurnOf } from '~/features/events/model/rotation-editor'
import { isRotation, type RuleEntry } from '~/features/events/model/rule-rotation'
import type { RuleAnswer, RuleHolder } from '~/features/events/model/rule-values'

/** A question's or a duty's draft in the repetition form: « Toujours » (its single control) or its list and first day. */
export interface DraftValue<T> {
  mode: 'always' | 'rotation'
  turns: DraftTurn<T>[]
  from: string
}

/**
 * A stored value as its draft: a rotation turn by turn (a turn still allowed, a removed one, an empty one), a single
 * value as « Toujours » with no turn yet.
 */
export function draftValueOf<T>(
  entry: RuleEntry<T> | undefined,
  today: string,
  stillThere: (turn: T) => boolean,
): DraftValue<T> {
  if (entry != null && isRotation(entry)) {
    return { mode: 'rotation', turns: entry.turns.map(turn => draftTurnOf(turn, stillThere)), from: entry.from }
  }
  return { mode: 'always', turns: [], from: today }
}

/** Whether a stored answer still names something the question offers: a person still with the congregation, an option. */
export function answerStillThere(
  field: Pick<KindField, 'type'> & { options?: string[] },
  people: { id: number }[],
): (answer: RuleAnswer) => boolean {
  return answer => {
    if (answer.memberId != null) return people.some(person => person.id === answer.memberId)
    if (field.type === 'choice') return answer.value === '' || (field.options ?? []).includes(answer.value)
    return true
  }
}

/** Whether a stored holder still names someone the duty takes: a person still with the congregation, a group, a text. */
export function holderStillThere(
  duty: { allowsGroup: boolean; allowsText: boolean },
  people: { id: number }[],
  groups: { id: number }[],
): (holder: RuleHolder) => boolean {
  return holder => {
    if (holder.kind === 'person') return people.some(person => person.id === holder.id)
    if (holder.kind === 'group') return duty.allowsGroup && groups.some(group => group.id === holder.id)
    return duty.allowsText
  }
}
