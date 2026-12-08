import { checkTextAnswer } from '~/features/events'
import { readAudienceField } from '~/features/events/model/audience-form'
import { readDutyHolderValue } from '~/features/events/model/duty-holder'
import { readEventFormat } from '~/features/events/model/event-format.type'
import type { RuleAnswer, RuleAnswers, RuleAssignees } from '~/features/events/model/rule-values'
import { ruleHolderOf } from '~/features/events/model/rule-values'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import type { RepetitionValues } from '~/features/events/server/repetition-writes.server'
import { isCalendarDay } from '~/shared/utils/calendar-day'
import { answersFrom, fieldRefusalErrors } from './events/_event-field-answers.server'

// The repetition form's answers and holders: its kind's questions as `field-<id>`, as the
// event form sends them, and each in-form duty's holder as `duty-<template item id>`, a person, `group:<id>`, `text:<text>` or
// empty for no one; who it is for
// as `audience`, only where the form offers it: a kind counted for the averages has none.

type Parsed = { values: Omit<RepetitionValues, 'name'> } | { errors: Record<string, string[]> }

/** The answers and people a repetition form sends, each checked as the event form checks its own. */
export function repetitionValuesFrom(
  formData: FormData,
  form: Pick<RepetitionFormData, 'fields' | 'duties' | 'audience'>,
): Parsed {
  const fieldValues: RuleAnswers = {}
  for (const answer of answersFrom(formData, form.fields)) {
    const field = form.fields.find(each => each.id === answer.fieldId)
    if (field == null) continue
    if (field.type === 'person') {
      if (answer.memberId == null) continue
      if (!Number.isInteger(answer.memberId))
        return { errors: fieldRefusalErrors({ fieldId: field.id, reason: 'person' }) }
      fieldValues[field.id] = { value: '', memberId: answer.memberId }
      continue
    }
    const checked = checkTextAnswer(field.type, field.options, answer.value ?? '')
    if (!checked.ok) return { errors: fieldRefusalErrors({ fieldId: field.id, reason: checked.reason }) }
    if (checked.value != null) fieldValues[field.id] = { value: checked.value, memberId: null }
  }
  for (const field of form.fields) {
    const posted = readRotationPost(formData.get(`field-${field.id}-rotation`))
    if (posted == null) continue
    const turns: (RuleAnswer | null)[] = []
    for (const raw of posted.turns) {
      const turn = answerTurn(field, raw)
      if (turn != null && 'refused' in turn)
        return { errors: fieldRefusalErrors({ fieldId: field.id, reason: turn.refused }) }
      turns.push(turn)
    }
    fieldValues[field.id] = { turns, from: posted.from, swaps: {} }
  }
  const assignees: RuleAssignees = {}
  for (const duty of form.duties) {
    const posted = readRotationPost(formData.get(`duty-${duty.id}-rotation`))
    if (posted != null) {
      // Each turn a holder as the picker values it, '' for an empty turn; a turn the duty does not allow is left out
      // when the repetition is saved, never shifting the others.
      const turns = posted.turns.map(raw =>
        typeof raw === 'string' ? ruleHolderOf(readDutyHolderValue(raw) ?? { kind: 'none' }) : null,
      )
      assignees[duty.id] = { turns, from: posted.from, swaps: {} }
      continue
    }
    const raw = formData.get(`duty-${duty.id}`)
    const holder = typeof raw === 'string' ? ruleHolderOf(readDutyHolderValue(raw) ?? { kind: 'none' }) : null
    if (holder != null) assignees[duty.id] = holder
  }
  const audience = form.audience == null ? undefined : readAudienceField(formData)
  const format = readEventFormat(formData.get('format'))
  return { values: { fieldValues, assignees, format, ...(audience !== undefined && { audience }) } }
}

/**
 * A rotation the form posts as JSON: its first day and its turns in order. Null when nothing is posted or the post is not a
 * rotation (a first day that is not a day is ignored, as no rotation is).
 */
function readRotationPost(raw: FormDataEntryValue | null): { from: string; turns: unknown[] } | null {
  if (typeof raw !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (parsed == null || typeof parsed !== 'object') return null
  const { from, turns } = parsed as { from?: unknown; turns?: unknown }
  if (typeof from !== 'string' || !isCalendarDay(from) || !Array.isArray(turns)) return null
  return { from, turns }
}

/** One answer turn as the form posts it: a value (checked as the question checks its own), or a person; null for an empty one. */
function answerTurn(
  field: RepetitionFormData['fields'][number],
  raw: unknown,
): RuleAnswer | null | { refused: Parameters<typeof fieldRefusalErrors>[0]['reason'] } {
  if (raw == null || typeof raw !== 'object') return null
  const { value, memberId } = raw as { value?: unknown; memberId?: unknown }
  if (field.type === 'person') {
    return Number.isInteger(memberId) && (memberId as number) > 0 ? { value: '', memberId: memberId as number } : null
  }
  const checked = checkTextAnswer(field.type, field.options, typeof value === 'string' ? value : '')
  if (!checked.ok) return { refused: checked.reason }
  return checked.value == null ? null : { value: checked.value, memberId: null }
}
