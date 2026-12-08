import { FormSection } from '@unitae/ui'
import { useState } from 'react'
import { Form, Link } from 'react-router'
import { dutyHolderValue } from '~/features/events/model/duty-holder'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import { AudienceField } from '~/features/events/ui/AudienceField'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import { DutyHolderField } from '~/features/events/ui/DutyHolderField'
import { EventFieldInputs } from '~/features/events/ui/EventFieldInputs'
import { EventFormatField } from '~/features/events/ui/EventFormatField'
import { RepetitionRhythm } from '~/features/events/ui/RepetitionRhythm'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'

interface RepetitionFormProps {
  form: RepetitionFormData
  today: string
  errors?: Record<string, string[]>
}

/**
 * A new repetition (board TourB-Repetition): its rhythm (its weekday, its hours on a kind of hours,
 * its first and last day), then its values. Field names match `repetitionCreationSchema`, `field-<id>` and `duty-<id>`.
 */
export function RepetitionForm({ form, today, errors = {} }: RepetitionFormProps) {
  const { kind } = form
  const { latestDay, startTime, endTime } = kind.habit
  const [terms, setTerms] = useState({ weekDay: latestDay ?? 1, startTime, endTime })
  const [validFrom, setValidFrom] = useState(today)
  const [validUntil, setValidUntil] = useState('')
  return (
    <Form method="post" className="flex max-w-3xl flex-col gap-6 pb-24">
      <input type="hidden" name="kindId" value={kind.id} />
      <RepetitionRhythm terms={terms} onChange={setTerms} wholeDays={kind.wholeDays} errors={errors}>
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
      </RepetitionRhythm>
      <RepetitionValueFields form={form} errors={errors} />
      <FormSaveBar changes={null} label={null}>
        <Button asChild variant="ghost">
          <Link to="/programs/repetitions">{m.common_cancel()}</Link>
        </Button>
        <SubmitButton>{m.repetitions_form_submit_new()}</SubmitButton>
      </FormSaveBar>
    </Form>
  )
}

/** Its events' name, who they are for, its answers to its kind's questions and its in-form people. */
export function RepetitionValueFields({
  form,
  errors,
}: {
  form: RepetitionFormData
  errors: Record<string, string[]>
}) {
  const { kind, rule } = form
  return (
    <>
      <FormSection title={m.repetitions_form_name()} description={m.repetitions_form_name_body()}>
        <div className="col-span-full flex flex-col gap-1.5">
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
        <div className="col-span-full">
          <EventFormatField id="repetition-format" value={rule?.format ?? null} error={errors.format} />
        </div>
      </FormSection>
      {form.audience != null && (
        <FormSection title={m.audience_title()} description={m.audience_repetition_hint()}>
          <div className="col-span-full">
            <AudienceField
              choices={form.audience.choices}
              defaultValue={form.audience.value}
              sendAlways={form.rule == null}
              errors={errors.audience}
            />
          </div>
        </FormSection>
      )}
      <EventFieldInputs
        form={{ fields: form.fields, answers: rule?.answers ?? [], people: form.people }}
        errors={errors}
      />
      {form.duties.length > 0 && (
        <FormSection
          title={[...new Set(form.duties.map(duty => duty.scheduleName ?? duty.name))].join(', ')}
          description={m.repetitions_form_duties_body()}
        >
          <div className="col-span-full flex flex-col gap-4">
            {form.duties.map(duty => (
              <div key={duty.id} className="flex flex-col gap-1.5">
                <Label htmlFor={`duty-${duty.id}`}>{duty.name}</Label>
                <DutyHolderField
                  id={`duty-${duty.id}`}
                  name={`duty-${duty.id}`}
                  people={form.people}
                  groups={form.groups}
                  kinds={duty}
                  defaultValue={dutyHolderValue(rule?.assignees[duty.id] ?? { kind: 'none' })}
                />
              </div>
            ))}
          </div>
        </FormSection>
      )}
      <FieldError messages={errors['']} />
    </>
  )
}
