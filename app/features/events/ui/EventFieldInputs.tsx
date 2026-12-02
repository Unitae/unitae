import { FormSection } from '@unitae/ui'
import type { ReactNode } from 'react'
import { type EventFieldValue, FIELD_VALUE_MAX, type KindField } from '~/features/events/model/kind-field.type'
import * as m from '~/i18n/paraglide/messages'
import { DateInput } from '~/shared/ui/DateInput'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PersonDropdown, type PersonOption } from '~/shared/ui/PersonDropdown'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'

/**
 * The kind's questions, the event's answers and the people a « person » question picks from (D15, D60): those still
 * with the congregation, and, apart, those an answer names who have left since.
 */
export interface EventFieldFormData {
  fields: KindField[]
  answers: EventFieldValue[]
  people: PersonOption[]
  named?: PersonOption[]
}

/** Who a person question offers: the congregation's people, and the one its answer names if they have left since. */
export function peopleFor(form: Pick<EventFieldFormData, 'people' | 'named'>, answer: EventFieldValue | undefined) {
  const departed = form.named?.find(person => person.id === answer?.memberId)
  return departed == null ? form.people : [departed, ...form.people]
}

// Radix refuses an empty item value: a choice left unanswered is sent as blank all the same, which clears it.
const NO_CHOICE = '__none__'

/**
 * « Informations » on « Modifier la réunion » and « Créer un nouvel évènement » (board « TourB-Type »): one input per question of
 * the event's kind, by its sort, named `field-<id>`. A « person » answer only names someone: no assignment, no notice
 * (D60). Nothing when the kind asks nothing.
 */
export function EventFieldInputs({
  form,
  errors,
  markOf,
}: {
  form: EventFieldFormData
  errors?: Record<string, string[]>
  /** Beside each question: on an event a repetition holds, whether its answer is the repetition's or its own (D55). */
  markOf?: (field: KindField, answer: EventFieldValue | undefined) => ReactNode
}) {
  if (form.fields.length === 0) return null
  const answerOf = (fieldId: number) => form.answers.find(answer => answer.fieldId === fieldId)
  return (
    <FormSection title={m.event_fields_section_title()} description={m.event_fields_section_body()}>
      <div className="flex flex-col gap-4">
        {form.fields.map(field => (
          <FieldInput
            key={field.id}
            field={field}
            answer={answerOf(field.id)}
            people={peopleFor(form, answerOf(field.id))}
            error={errors?.[`field-${field.id}`]?.[0]}
            mark={markOf?.(field, answerOf(field.id))}
          />
        ))}
      </div>
    </FormSection>
  )
}

/** One question's input, by its sort, with the error its last save got. */
function FieldInput({
  field,
  answer,
  people,
  error,
  mark,
}: {
  field: KindField
  answer: EventFieldValue | undefined
  people: PersonOption[]
  error: string | undefined
  mark?: ReactNode
}) {
  const id = `field-${field.id}`
  const describedBy = error == null ? undefined : `${id}-error`
  const invalid = { 'aria-invalid': error != null, 'aria-describedby': describedBy }
  const value = answer?.value ?? ''
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <Label htmlFor={id}>{field.name}</Label>
        {mark}
      </span>
      {field.type === 'longText' && (
        <Textarea id={id} name={id} rows={3} maxLength={FIELD_VALUE_MAX.longText} defaultValue={value} {...invalid} />
      )}
      {(field.type === 'text' || field.type === 'link') && (
        <Input
          id={id}
          name={id}
          type={field.type === 'link' ? 'url' : 'text'}
          maxLength={FIELD_VALUE_MAX[field.type]}
          defaultValue={value}
          {...invalid}
        />
      )}
      {/* No answer yet is no date: the field cannot read an empty one. */}
      {field.type === 'date' && <DateInput id={id} name={id} defaultValue={value === '' ? null : value} {...invalid} />}
      {field.type === 'choice' && <ChoiceInput id={id} field={field} value={value} invalid={invalid} />}
      {field.type === 'person' && (
        <PersonDropdown
          id={id}
          name={id}
          people={people}
          defaultValue={answer?.memberId == null ? '' : String(answer.memberId)}
          allowNone
          {...invalid}
        />
      )}
      {error != null && (
        <p id={describedBy} className="text-danger-text text-xs">
          {error}
        </p>
      )}
    </div>
  )
}

/** A choice among the question's options, or none. */
function ChoiceInput({
  id,
  field,
  value,
  invalid,
}: {
  id: string
  field: KindField
  value: string
  invalid: { 'aria-invalid': boolean; 'aria-describedby': string | undefined }
}) {
  return (
    <Select name={id} defaultValue={value === '' ? NO_CHOICE : value}>
      <SelectTrigger id={id} className="w-full" {...invalid}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_CHOICE}>{m.event_fields_no_choice()}</SelectItem>
        {/* An answer no longer among the options still shows, so a save never changes it unasked. */}
        {value !== '' && !field.options.includes(value) && <SelectItem value={value}>{value}</SelectItem>}
        {field.options.map(option => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
