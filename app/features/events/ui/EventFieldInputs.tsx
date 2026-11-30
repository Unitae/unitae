import { FormSection } from '@unitae/ui'
import type { EventFieldValue, KindField } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'
import { DateInput } from '~/shared/ui/DateInput'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PersonDropdown, type PersonOption } from '~/shared/ui/PersonDropdown'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'

/** The kind's questions, the event's answers and the people a « person » question picks from (D15, D60). */
export interface EventFieldFormData {
  fields: KindField[]
  answers: EventFieldValue[]
  people: PersonOption[]
}

// Radix refuses an empty item value: a choice left unanswered is sent as blank all the same, which clears it.
const NO_CHOICE = '__none__'

/**
 * « Informations » on « Modifier la réunion » (board « TourB-Type »): one input per question of the event's kind, by its
 * sort, named `field-<id>`. A « person » answer only names someone: no assignment, no notice (D60). Nothing when the
 * kind asks nothing.
 */
export function EventFieldInputs({ form, errors }: { form: EventFieldFormData; errors?: Record<string, string[]> }) {
  if (form.fields.length === 0) return null
  const answerOf = (fieldId: number) => form.answers.find(answer => answer.fieldId === fieldId)
  return (
    <FormSection title={m.event_fields_section_title()} description={m.event_fields_section_body()}>
      <div className="flex flex-col gap-4">
        {form.fields.map(field => {
          const id = `field-${field.id}`
          const answer = answerOf(field.id)
          const error = errors?.[id]?.[0]
          const describedBy = error == null ? undefined : `${id}-error`
          return (
            <div key={field.id} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={id}>{field.name}</Label>
              {field.type === 'longText' && (
                <Textarea
                  id={id}
                  name={id}
                  rows={3}
                  defaultValue={answer?.value ?? ''}
                  aria-invalid={error != null}
                  aria-describedby={describedBy}
                />
              )}
              {(field.type === 'text' || field.type === 'link') && (
                <Input
                  id={id}
                  name={id}
                  type={field.type === 'link' ? 'url' : 'text'}
                  defaultValue={answer?.value ?? ''}
                  aria-invalid={error != null}
                  aria-describedby={describedBy}
                />
              )}
              {field.type === 'date' && <DateInput id={id} name={id} defaultValue={answer?.value ?? ''} />}
              {field.type === 'choice' && <ChoiceInput id={id} field={field} value={answer?.value ?? ''} />}
              {field.type === 'person' && (
                <PersonDropdown
                  id={id}
                  name={id}
                  people={form.people}
                  defaultValue={answer?.memberId == null ? '' : String(answer.memberId)}
                  allowNone
                  aria-invalid={error != null}
                  aria-describedby={describedBy}
                />
              )}
              {error != null && (
                <p id={describedBy} className="text-danger-text text-xs">
                  {error}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </FormSection>
  )
}

/** A choice among the question's options, or none. */
function ChoiceInput({ id, field, value }: { id: string; field: KindField; value: string }) {
  return (
    <Select name={id} defaultValue={value === '' ? NO_CHOICE : value}>
      <SelectTrigger id={id} className="w-full">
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
