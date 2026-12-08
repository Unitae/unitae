import { FormSection, SegmentedControl } from '@unitae/ui'
import { Link } from 'react-router'

import { FOR_EVERYONE } from '~/features/events/model/audience'
import type { AudienceChoices } from '~/features/events/model/audience-form'
import type { CreationTemplate } from '~/features/events/model/programme-creation'
import { AudienceField } from '~/features/events/ui/AudienceField'
import { EventFormatField } from '~/features/events/ui/EventFormatField'
import * as m from '~/i18n/paraglide/messages'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import type { PersonOption } from '~/shared/ui/PersonDropdown'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { isCalendarDay } from '~/shared/utils/calendar-day'
import { cn } from '~/shared/utils/utils'
import { EventFieldInputs } from '../EventFieldInputs'
import { CreationScheduleList } from './CreationScheduleList'
import type { CreationErrors } from './creation-errors'
import { DayField, FieldError, TimeField } from './creation-fields'
import { templateLine, weekdayName } from './creation-labels'
import type { FreeformSpan, ProgrammeCreationState } from './use-programme-creation'

const FREEFORM = 'freeform'

interface SectionsProps {
  state: ProgrammeCreationState
  templates: CreationTemplate[]
  errors: CreationErrors
  today: string
  canFreeform: boolean
  /** The event the kind already has on the day refused. */
  existingId: number | undefined
  /** Whom a « person » question may name. */
  people: PersonOption[]
  /** What « Pour qui » offers. */
  audienceChoices: AudienceChoices
}

/** What to create and when: any kind's event, a regular meeting included, or another event with its own name and hours. */
export function CreationSingleSections(props: SectionsProps) {
  const { state, templates, errors, today, canFreeform, existingId, people, audienceChoices } = props
  const { template } = state
  const freeform = state.choice === FREEFORM
  const weekDay = isCalendarDay(state.day) ? new Date(`${state.day}T12:00:00Z`).getUTCDay() : null
  const wholeDays = freeform ? state.span === 'days' : template?.wholeDays === true
  const usualDay = template?.habit.usualDay ?? null
  const moved = usualDay != null && weekDay != null && weekDay !== usualDay
  const dateField = (
    <DayField
      id="creation-day"
      name="day"
      label={m.programs_new_day_label()}
      value={state.day}
      onChange={state.setDay}
      min={today}
      errors={errors.day}
    />
  )
  // A responsible of one kind only has nothing to choose: the kind is stated, not offered as a lone radio.
  const lone = templates.length === 1 && !canFreeform ? templates[0] : undefined

  return (
    <>
      <FormSection title={m.programs_new_template_title()} description={m.programs_new_template_description()}>
        {lone != null ? (
          <p className="col-span-full flex flex-col gap-0.5 rounded-md border border-border px-3 py-2.5">
            <span className="flex items-center gap-2 font-medium text-sm">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: lone.color }}
              />
              {lone.name}
            </span>
            <span className="text-muted-foreground text-sm tabular-nums">{templateLine(lone)}</span>
          </p>
        ) : (
          <RadioGroup
            value={state.choice == null ? '' : String(state.choice)}
            onValueChange={value => state.setChoice(value === FREEFORM ? FREEFORM : Number(value))}
            aria-label={m.programs_new_template_title()}
            className="col-span-full gap-1.5"
          >
            {templates.map(option => (
              <ChoiceCard
                key={option.id}
                value={String(option.id)}
                picked={state.choice === option.id}
                color={option.color}
                label={option.name}
                description={templateLine(option)}
              />
            ))}
            {canFreeform && (
              <ChoiceCard
                value={FREEFORM}
                picked={freeform}
                label={m.programs_new_freeform_name()}
                description={m.programs_new_freeform_description()}
              />
            )}
          </RadioGroup>
        )}
        {template != null && <input type="hidden" name="templateId" value={template.id} />}
        {template != null && (
          <div className="col-span-full rounded-md border border-border">
            <p className="border-border border-b px-3 py-2 font-medium text-sm">{m.programs_new_schedules_title()}</p>
            <CreationScheduleList schedules={template.schedules} typeName={template.name} className="py-1" />
          </div>
        )}
        <FieldError messages={errors.templateId} />
      </FormSection>

      {freeform && (
        <FormSection title={m.programs_new_name_label()} description={m.programs_new_name_description()}>
          <div className="col-span-full flex flex-col gap-1.5">
            <Label htmlFor="creation-name">{m.programs_new_name_label()}</Label>
            <Input
              id="creation-name"
              name="name"
              value={state.name}
              onChange={event => state.setName(event.target.value)}
              aria-invalid={errors.name != null}
            />
            <FieldError messages={errors.name} />
          </div>
        </FormSection>
      )}

      {(template != null || freeform) && (
        <FormSection
          title={m.programs_new_date_title()}
          description={wholeDays ? m.programs_new_date_description_days() : m.programs_new_date_description()}
        >
          {freeform && (
            <div className="col-span-full flex flex-col gap-2">
              <SegmentedControl<FreeformSpan>
                aria-label={m.programs_new_date_title()}
                value={state.span}
                onValueChange={state.setSpan}
                className="w-fit"
                options={[
                  { value: 'hours', label: m.programs_new_span_hours() },
                  { value: 'days', label: m.programs_new_span_days() },
                ]}
              />
              <input type="hidden" name="span" value={state.span} />
            </div>
          )}
          {wholeDays ? (
            // Whole days: the first and the last day side by side, no hours. A kind's own length prefills its last day.
            <div className="col-span-full grid grid-cols-2 items-start gap-3">
              {dateField}
              <DayField
                id="creation-last-day"
                name="lastDay"
                label={m.programs_edit_last_day_label()}
                value={freeform ? state.lastDay : state.kindLastDay}
                onChange={freeform ? state.setLastDay : state.setKindLastDay}
                min={isCalendarDay(state.day) ? state.day : today}
                errors={errors.lastDay}
              />
            </div>
          ) : (
            dateField
          )}
          {existingId != null && errors.day != null && (
            <Link
              to={`/programs/events/${existingId}`}
              className="col-span-full -mt-2 text-brand-text text-sm underline-offset-4 hover:underline"
            >
              {m.programs_new_see_existing()}
            </Link>
          )}
          {!wholeDays && <HoursFields errors={errors} state={state} />}
          {/* « Format », not set by default: « Non précisé » sends nothing the event keeps. */}
          <div className="col-span-full">
            <EventFormatField id="creation-format" value={null} />
          </div>
          {moved && (
            <p className="col-span-full text-faint text-sm">
              {m.programs_new_moved_hint({ usual: weekdayName(usualDay) })}
            </p>
          )}
        </FormSection>
      )}
      {/* Who it is for: its kind's default, set again when the kind changes; none on a kind counted. */}
      {(freeform || template?.audience != null) && (
        <FormSection title={m.audience_title()} description={m.audience_event_hint()}>
          <div className="col-span-full">
            <AudienceField
              key={freeform ? FREEFORM : template?.id}
              choices={audienceChoices}
              defaultValue={freeform ? FOR_EVERYONE : (template?.audience ?? FOR_EVERYONE)}
              sendAlways
              errors={errors.audience ?? undefined}
            />
          </div>
        </FormSection>
      )}
      {/* Its kind's questions, for a meeting created on its own. */}
      {template != null && !freeform && (
        <EventFieldInputs
          form={{ fields: template.fields, answers: [], people }}
          errors={errors as Record<string, string[]>}
        />
      )}
    </>
  )
}

/** The start and the end: « Autre évènement »'s own, or a kind's prefilled with its usual hours and editable. */
function HoursFields({ errors, state }: { errors: CreationErrors; state: ProgrammeCreationState }) {
  return (
    <>
      <TimeField
        id="creation-start"
        name="startTime"
        label={m.programs_new_start_label()}
        value={state.startTime}
        onChange={state.setStartTime}
        errors={errors.startTime}
      />
      <TimeField
        id="creation-end"
        name="endTime"
        label={m.programs_new_end_label()}
        value={state.endTime}
        onChange={state.setEndTime}
        errors={errors.endTime}
      />
    </>
  )
}

function ChoiceCard({
  value,
  picked,
  color,
  label,
  description,
}: {
  value: string
  picked: boolean
  color?: string
  label: string
  description: string
}) {
  const id = `creation-choice-${value}`
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition-colors duration-(--u-duration-fast)',
        picked ? 'border-brand bg-brand-soft' : 'border-border hover:bg-hover',
      )}
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium text-sm">
          {color != null && (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          )}
          {label}
        </span>
        <span className="text-muted-foreground text-sm tabular-nums">{description}</span>
      </span>
    </label>
  )
}
