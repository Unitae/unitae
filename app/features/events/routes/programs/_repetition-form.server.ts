import { checkTextAnswer } from '~/features/events'
import { readAudienceField } from '~/features/events/model/audience-form'
import { readDutyHolderValue } from '~/features/events/model/duty-holder'
import { readEventFormat } from '~/features/events/model/event-format.type'
import { type RuleAnswers, type RuleAssignees, ruleHolderOf } from '~/features/events/model/rule-values'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import type { RepetitionValues } from '~/features/events/server/repetition-writes.server'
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
  const assignees: RuleAssignees = {}
  for (const duty of form.duties) {
    const raw = formData.get(`duty-${duty.id}`)
    const holder = typeof raw === 'string' ? ruleHolderOf(readDutyHolderValue(raw) ?? { kind: 'none' }) : null
    if (holder != null) assignees[duty.id] = holder
  }
  const audience = form.audience == null ? undefined : readAudienceField(formData)
  const format = readEventFormat(formData.get('format'))
  return { values: { fieldValues, assignees, format, ...(audience !== undefined && { audience }) } }
}
