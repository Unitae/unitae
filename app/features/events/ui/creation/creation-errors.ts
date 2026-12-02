import type { SingleChoice } from './use-programme-creation'

export type CreationErrors = Record<string, string[] | null | undefined>

/** What the action answers when it refuses: the form's errors with what was sent, and the event a taken day already has. */
export interface CreationActionData {
  result: { error?: CreationErrors | null; initialValue?: Record<string, unknown> | null }
  existingId?: number
}

/** What the last answer still refuses, for what is picked now. */
export interface StandingRefusal {
  errors: CreationErrors
  existingId: number | undefined
}

/**
 * The refusal as it still stands: another kind's says nothing of the one picked since, nor does a day's of another day.
 * An error of the whole form, or a kind asked for, stays until the form is sent again.
 */
export function standingRefusal(
  answer: CreationActionData | undefined,
  picked: { choice: SingleChoice; day: string },
): StandingRefusal {
  const { '': ofForm, templateId: ofKind, day: ofDay, ...others } = answer?.result.error ?? {}
  const sent = answer?.result.initialValue
  const sentChoice = sent?.mode === 'freeform' ? 'freeform' : Number(sent?.templateId)
  const sameChoice = sentChoice === picked.choice
  const sameDay = sameChoice && (sent?.day ?? '') === picked.day
  return {
    errors: {
      ...(sameChoice ? others : {}),
      ...(sameDay && ofDay != null ? { day: ofDay } : {}),
      // Asked for when no kind was sent, so it is never about the one picked.
      ...(ofKind != null ? { templateId: ofKind } : {}),
      ...(ofForm != null ? { '': ofForm } : {}),
    },
    existingId: sameDay ? answer?.existingId : undefined,
  }
}
