import { FormSection } from '@unitae/ui'
import { useEffect, useState } from 'react'
import { Form, Link } from 'react-router'
import { dutyHolderValue } from '~/features/events/model/duty-holder'
import {
  answerStillThere,
  type DraftValue,
  draftValueOf,
  holderStillThere,
} from '~/features/events/model/repetition-drafts'
import { isRotation, valueOn } from '~/features/events/model/rule-rotation'
import type { RuleAnswer, RuleHolder } from '~/features/events/model/rule-values'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import { AudienceField } from '~/features/events/ui/AudienceField'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import { DutyHolderField } from '~/features/events/ui/DutyHolderField'
import { EventFieldInput } from '~/features/events/ui/EventFieldInputs'
import { EventFormatField } from '~/features/events/ui/EventFormatField'
import { RepetitionRhythm } from '~/features/events/ui/RepetitionRhythm'
import { RotatingValue, RotationModeControl } from '~/features/events/ui/RotatingValue'
import {
  AnswerTurnPicker,
  answerTurnLabel,
  DutyTurnPicker,
  dutyTurnLabel,
} from '~/features/events/ui/RotationTurnPickers'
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
  /** Told the names of the values whose list or mode changed since the page was read (the change dialog asks for a day). */
  onListsChange?: (changed: string[]) => void
}

/**
 * A new repetition (board TourB-Repetition): its rhythm (its weekday, its hours on a kind of hours,
 * its first and last day), then its values. Field names match `repetitionCreationSchema`, `field-<id>` and `duty-<id>`.
 */
export function RepetitionForm({ form, today, errors = {}, onListsChange }: RepetitionFormProps) {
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
          <p className="text-muted-foreground m-0 text-xs">{m.repetitions_form_until_hint()}</p>
          <FieldError messages={errors.validUntil} />
        </div>
      </RepetitionRhythm>
      <RepetitionValueFields form={form} errors={errors} today={today} onListsChange={onListsChange} />
      <FormSaveBar changes={null} label={null}>
        <Button asChild variant="ghost">
          <Link to="/programs/repetitions">{m.common_cancel()}</Link>
        </Button>
        <SubmitButton>{m.repetitions_form_submit_new()}</SubmitButton>
      </FormSaveBar>
    </Form>
  )
}

interface Drafts {
  fields: Record<number, DraftValue<RuleAnswer>>
  duties: Record<number, DraftValue<RuleHolder>>
}

function initialDrafts(form: RepetitionFormData, today: string): Drafts {
  const { rule } = form
  return {
    fields: Object.fromEntries(
      form.fields.map(field => [
        field.id,
        draftValueOf(
          rule?.answers.find(a => a.fieldId === field.id)?.entry,
          today,
          answerStillThere(field, form.people),
        ),
      ]),
    ),
    duties: Object.fromEntries(
      form.duties.map(duty => [
        duty.id,
        draftValueOf(rule?.assignees[duty.id], today, holderStillThere(duty, form.people, form.groups)),
      ]),
    ),
  }
}

/**
 * The values of a repetition: its name, its format, who it is for, its answers to its kind's questions and its in-form
 * people. Each question and each duty is « Toujours » (one value) or « À tour de rôle » (a list, see RotatingValue).
 * The questions share one « Informations » section, in their order.
 */
export function RepetitionValueFields({
  form,
  errors,
  today,
  onListsChange,
}: {
  form: RepetitionFormData
  errors: Record<string, string[]>
  today: string
  onListsChange?: (changed: string[]) => void
}) {
  const { kind, rule } = form
  const [drafts, setDrafts] = useState(() => initialDrafts(form, today))
  const [initialState] = useState(() => initialDrafts(form, today))
  const changedNames = [
    ...form.fields
      .filter(field => JSON.stringify(drafts.fields[field.id]) !== JSON.stringify(initialState.fields[field.id]))
      .map(field => field.name),
    ...form.duties
      .filter(duty => JSON.stringify(drafts.duties[duty.id]) !== JSON.stringify(initialState.duties[duty.id]))
      .map(duty => duty.name),
  ]
  const changedKey = changedNames.join('\n')
  // biome-ignore lint/correctness/useExhaustiveDependencies: told when the set of names changes, not on each render
  useEffect(() => onListsChange?.(changedNames), [changedKey])
  const setField = (fieldId: number, patch: Partial<DraftValue<RuleAnswer>>) =>
    setDrafts(current => ({
      ...current,
      fields: { ...current.fields, [fieldId]: { ...current.fields[fieldId], ...patch } },
    }))
  const setDuty = (dutyId: number, patch: Partial<DraftValue<RuleHolder>>) =>
    setDrafts(current => ({
      ...current,
      duties: { ...current.duties, [dutyId]: { ...current.duties[dutyId], ...patch } },
    }))
  // A question held as one value shows its own input: the stored answer, its first week's turn for a rotation.
  const singleAnswerOf = (fieldId: number) => {
    const entry = rule?.answers.find(answer => answer.fieldId === fieldId)?.entry
    if (entry == null || isRotation(entry)) return undefined
    return { fieldId, value: entry.value, memberId: entry.memberId }
  }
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
      {form.fields.length > 0 && (
        <FormSection title={m.event_fields_section_title()} description={m.event_fields_section_body()}>
          <div className="col-span-full flex flex-col gap-4">
            {form.fields.map(field => {
              const draft = drafts.fields[field.id]
              const mode = (
                <RotationModeControl
                  label={field.name}
                  mode={draft.mode}
                  onModeChange={next => setField(field.id, { mode: next })}
                />
              )
              if (draft.mode === 'always') {
                return (
                  <EventFieldInput
                    key={field.id}
                    field={field}
                    answer={singleAnswerOf(field.id)}
                    people={form.people}
                    error={errors[`field-${field.id}`]?.[0]}
                    mark={mode}
                  />
                )
              }
              return (
                <RotatingValue<RuleAnswer>
                  key={field.id}
                  name={`field-${field.id}`}
                  title={field.name}
                  today={today}
                  mode={draft.mode}
                  onModeChange={next => setField(field.id, { mode: next })}
                  single={null}
                  turns={draft.turns}
                  onTurnsChange={turns => setField(field.id, { turns })}
                  from={draft.from}
                  onFromChange={from => setField(field.id, { from })}
                  renderTurn={(turn, onChange, index) => (
                    <AnswerTurnPicker
                      id={`field-${field.id}-turn-${index}`}
                      field={field}
                      people={form.people}
                      turn={turn}
                      onChange={onChange}
                    />
                  )}
                  labelOf={turn => answerTurnLabel(turn, form.people)}
                  serialize={turn => ({ value: turn.value, memberId: turn.memberId })}
                  error={errors[`field-${field.id}`]?.[0]}
                />
              )
            })}
          </div>
        </FormSection>
      )}
      {form.duties.length > 0 && (
        <FormSection
          title={[...new Set(form.duties.map(duty => duty.scheduleName ?? duty.name))].join(', ')}
          description={m.repetitions_form_duties_body()}
        >
          <div className="col-span-full flex flex-col gap-4">
            {form.duties.map(duty => {
              const draft = drafts.duties[duty.id]
              // The first other duty turning through a list: « Décaler d’un cran » fills this one from it.
              const source = form.duties.find(
                other => other.id !== duty.id && drafts.duties[other.id]?.mode === 'rotation',
              )
              const sourceDraft = source == null ? undefined : drafts.duties[source.id]
              return (
                <RotatingValue<RuleHolder>
                  key={duty.id}
                  name={`duty-${duty.id}`}
                  title={duty.name}
                  today={today}
                  mode={draft.mode}
                  onModeChange={mode => setDuty(duty.id, { mode })}
                  single={
                    <DutyHolderField
                      id={`duty-${duty.id}`}
                      name={`duty-${duty.id}`}
                      people={form.people}
                      groups={form.groups}
                      kinds={duty}
                      defaultValue={dutyHolderValue(valueOn(rule?.assignees[duty.id], today) ?? { kind: 'none' })}
                    />
                  }
                  turns={draft.turns}
                  onTurnsChange={turns => setDuty(duty.id, { turns })}
                  from={draft.from}
                  onFromChange={from => setDuty(duty.id, { from })}
                  renderTurn={(turn, onChange, index) => (
                    <DutyTurnPicker
                      id={`duty-${duty.id}-turn-${index}`}
                      duty={duty}
                      people={form.people}
                      groups={form.groups}
                      turn={turn}
                      onChange={onChange}
                    />
                  )}
                  labelOf={turn => dutyTurnLabel(turn, form.people, form.groups)}
                  serialize={holder => dutyHolderValue(holder)}
                  shift={
                    source == null || sourceDraft == null
                      ? undefined
                      : { source: source.name, turns: sourceDraft.turns }
                  }
                  error={errors[`duty-${duty.id}`]?.[0]}
                />
              )
            })}
          </div>
        </FormSection>
      )}
      <FieldError messages={errors['']} />
    </>
  )
}
