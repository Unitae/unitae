import { FormSection } from '@unitae/ui'
import { useState } from 'react'
import { Form, Link } from 'react-router'
import { dayLabel } from '~/features/events/model/day-label'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import { FieldError, TimeField } from '~/features/events/ui/creation/creation-fields'
import { EventFieldInputs } from '~/features/events/ui/EventFieldInputs'
import { repetitionTitle } from '~/features/events/ui/repetition-labels'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PersonDropdown } from '~/shared/ui/PersonDropdown'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'

/** Monday first, as the weeks of the programmes list. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

interface RepetitionFormProps {
  form: RepetitionFormData
  today: string
  errors?: Record<string, string[]>
}

/**
 * The repetition form (board TourB-Repetition, spec D55; plan 7d-2d): a new repetition's rhythm (its weekday, its hours
 * on a kind of hours, its first and last day), then its events' name, its answers to its kind's questions and the people
 * of its kind's in-form duties (D59). On a repetition that exists its rhythm shows as it is: it changes from a date.
 * Field names match `repetitionCreationSchema`, `field-<id>` and `duty-<id>`.
 */
export function RepetitionForm({ form, today, errors = {} }: RepetitionFormProps) {
  const { kind, rule } = form
  const creating = rule == null
  return (
    <Form method="post" className="flex max-w-3xl flex-col gap-6 pb-24">
      {creating && <input type="hidden" name="kindId" value={kind.id} />}
      {creating ? (
        <RhythmFields form={form} today={today} errors={errors} />
      ) : (
        <FormSection title={m.repetitions_form_rhythm()} description={m.repetitions_form_rhythm_fixed()}>
          <p className="m-0 text-sm">
            {repetitionTitle({ ...rule, ended: false, next: null, upcomingEvents: 0, ownEvents: 0 }, kind)}
          </p>
        </FormSection>
      )}
      <FormSection title={m.repetitions_form_name()} description={m.repetitions_form_name_body()}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="repetition-name">{m.repetitions_form_name()}</Label>
          <Input
            id="repetition-name"
            name="name"
            defaultValue={rule?.name ?? ''}
            placeholder={kind.name}
            maxLength={120}
          />
          <FieldError messages={errors.name} />
        </div>
      </FormSection>
      <EventFieldInputs
        form={{ fields: form.fields, answers: rule?.answers ?? [], people: form.people }}
        errors={errors}
      />
      {form.duties.length > 0 && (
        <FormSection
          title={[...new Set(form.duties.map(duty => duty.scheduleName ?? duty.name))].join(', ')}
          description={m.repetitions_form_duties_body()}
        >
          <div className="flex flex-col gap-4">
            {form.duties.map(duty => (
              <div key={duty.id} className="flex flex-col gap-1.5">
                <Label htmlFor={`duty-${duty.id}`}>{duty.name}</Label>
                <PersonDropdown
                  id={`duty-${duty.id}`}
                  name={`duty-${duty.id}`}
                  people={form.people}
                  defaultValue={rule?.assignees[duty.id] == null ? '' : String(rule.assignees[duty.id])}
                  allowNone
                />
              </div>
            ))}
          </div>
        </FormSection>
      )}
      <FieldError messages={errors['']} />
      <FormSaveBar changes={null} label={null}>
        <Button asChild variant="ghost">
          <Link to={creating ? '/programs/repetitions' : `/programs/repetitions?repetition=${rule.id}`}>
            {m.common_cancel()}
          </Link>
        </Button>
        <SubmitButton>{creating ? m.repetitions_form_submit_new() : m.repetitions_form_submit()}</SubmitButton>
      </FormSaveBar>
    </Form>
  )
}

/** A new repetition's weekday, hours (none on a kind of whole days) and days, prefilled from its kind. */
function RhythmFields({
  form,
  today,
  errors,
}: {
  form: RepetitionFormData
  today: string
  errors: Record<string, string[]>
}) {
  const { kind } = form
  const [weekDay, setWeekDay] = useState(String(kind.weekDay ?? 1))
  const [startTime, setStartTime] = useState(kind.startTime)
  const [endTime, setEndTime] = useState(kind.endTime)
  const [validFrom, setValidFrom] = useState(today)
  const [validUntil, setValidUntil] = useState('')
  return (
    <FormSection title={m.repetitions_form_rhythm()} description={m.repetitions_form_rhythm_body()}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="repetition-weekday">{m.repetitions_form_weekday()}</Label>
          <Select name="weekDay" value={weekDay} onValueChange={setWeekDay}>
            <SelectTrigger id="repetition-weekday" className="w-full sm:w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEK.map(day => (
                <SelectItem key={day} value={String(day)}>
                  {dayLabel(day)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={errors.weekDay} />
        </div>
        {!kind.wholeDays && (
          <>
            <TimeField
              id="repetition-start"
              name="startTime"
              label={m.repetitions_form_start()}
              value={startTime}
              onChange={setStartTime}
              errors={errors.startTime}
            />
            <TimeField
              id="repetition-end"
              name="endTime"
              label={m.repetitions_form_end()}
              value={endTime}
              onChange={setEndTime}
              errors={errors.endTime}
            />
          </>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="repetition-from">{m.repetitions_form_from()}</Label>
          <DateInput
            id="repetition-from"
            name="validFrom"
            value={validFrom || null}
            min={today}
            onChange={next => setValidFrom(next ?? '')}
          />
          <FieldError messages={errors.validFrom} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="repetition-until">{m.repetitions_form_until()}</Label>
          <DateInput
            id="repetition-until"
            name="validUntil"
            value={validUntil || null}
            min={validFrom || today}
            onChange={next => setValidUntil(next ?? '')}
          />
          <p className="m-0 text-muted-foreground text-xs">{m.repetitions_form_until_hint()}</p>
          <FieldError messages={errors.validUntil} />
        </div>
      </div>
    </FormSection>
  )
}
