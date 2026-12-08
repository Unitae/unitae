import { FormSection } from '@unitae/ui'
import { useEffect, useState } from 'react'
import { Link, type useFetcher } from 'react-router'
import { type Audience, namesNobody, sameAudience } from '~/features/events/model/audience'
import type { AudienceChoices } from '~/features/events/model/audience-form'
import type { EventFormatValue } from '~/features/events/model/event-format.type'
import type { EventFieldValue, KindField } from '~/features/events/model/kind-field.type'
import { AudienceField } from '~/features/events/ui/AudienceField'
import { repetitionTitle } from '~/features/events/ui/repetition-labels'
import * as m from '~/i18n/paraglide/messages'
import { getRoleDisplayName } from '~/shared/types/role'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { formatDateForInput, formatTimeForInput } from '~/shared/utils/event-time'
import { formatDay } from '~/shared/utils/format-day'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { type EventFieldFormData, EventFieldInputs } from './EventFieldInputs'
import { EventFormatField, eventFormatLabel } from './EventFormatField'
import { OwnValueMark } from './OwnValueMark'

type FormReply = { error?: Record<string, string[]> }

/** What an event's repetition says of it, as its loader sends it. */
export interface EventOrigin {
  ruleId: number
  weekDay: number
  startTime: string
  endTime: string
  name: string
  /** It changed from a date, and this event stayed as it was. */
  leftBehind: boolean
  startDate: Date | string
  endDate: Date | string
  /** « Format » the repetition gives its events. */
  format?: EventFormatValue | null
  answers: EventFieldValue[]
  /** Who the repetition's events are for. */
  audience?: Audience
}

/** Who the event is for and what « Pour qui » offers. */
export interface AudienceForm {
  value: Audience
  choices: AudienceChoices
}

const FORM_ID = 'event-info-form'

interface EventInfoPanelProps {
  /** `allDay`: whole days, a first and a last day with no hours. */
  event: {
    name: string
    startDate: Date | string
    endDate: Date | string
    allDay?: boolean
    format?: EventFormatValue | null
  }
  timezone: string
  fetcher: ReturnType<typeof useFetcher>
  /** Whether the fields hold changes not saved yet: the page guards leaving and makes room for the save bar. */
  onDirtyChange: (dirty: boolean) => void
  /** Its kind's questions and its answers. */
  fieldForm?: EventFieldFormData
  /** What its repetition says of it: each value marked as the repetition's or its own. */
  origin?: EventOrigin
  /** Who it is for; none for a kind counted for the averages. */
  audienceForm?: AudienceForm
}

/**
 * « Modifier la réunion »: the meeting's name, date and times, as Réglages lays a form out (a section per subject, the
 * save bar with the number of changes once something changed). Its schedules have their own page each.
 */
export function EventInfoPanel(props: EventInfoPanelProps) {
  const [version, setVersion] = useState(0)
  const { event } = props
  // A new starting point after « Annuler », and once a save brings the saved values back.
  const answers = JSON.stringify(props.fieldForm?.answers ?? [])
  const audience = JSON.stringify(props.audienceForm?.value ?? null)
  const key = `${version}|${event.name}|${String(event.startDate)}|${String(event.endDate)}|${answers}|${audience}`
  return <EventInfoForm key={key} {...props} onCancel={() => setVersion(current => current + 1)} />
}

function EventInfoForm({
  event,
  timezone,
  fetcher,
  onDirtyChange,
  onCancel,
  fieldForm,
  origin,
  audienceForm,
}: EventInfoPanelProps & { onCancel: () => void }) {
  const { ref, changes } = useFormChanges()
  useEffect(() => onDirtyChange(changes > 0), [changes, onDirtyChange])
  const errors = (fetcher.data as FormReply | undefined)?.error
  // The last day never before the first: the calendar offers none earlier.
  const [firstDay, setFirstDay] = useState(formatDateForInput(event.startDate, timezone))
  const refused = (name: string) =>
    errors?.[name]?.[0] == null ? {} : { 'aria-invalid': true, 'aria-describedby': `${name}-error` }
  const why = (name: string) =>
    errors?.[name]?.[0] != null && (
      <p id={`${name}-error`} className="text-danger-text text-xs">
        {errors[name][0]}
      </p>
    )

  return (
    <>
      {origin != null && <RepetitionBanner origin={origin} />}
      <fetcher.Form id={FORM_ID} ref={ref} method="post" className="flex flex-col">
        <input type="hidden" name="intent" value="update-event" />
        <FormSection title={m.programs_edit_section_name_title()} description={m.programs_edit_section_name_body()}>
          <div className="flex flex-col gap-1.5">
            <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <Label htmlFor="name">{m.common_name()}</Label>
              {origin != null && <OwnValueMark own={event.name !== origin.name} back={origin.name} target="name" />}
            </span>
            <Input id="name" name="name" defaultValue={event.name} required />
          </div>
          <EventFormatField
            id="event-format"
            value={event.format ?? null}
            mark={
              origin == null ? undefined : (
                <OwnValueMark
                  own={(event.format ?? null) !== (origin.format ?? null)}
                  back={eventFormatLabel(origin.format ?? null)}
                  target="format"
                />
              )
            }
          />
        </FormSection>
        {event.allDay ? (
          <FormSection title={m.programs_edit_section_days_title()} description={m.programs_edit_section_days_body()}>
            <div className="grid grid-cols-2 items-start gap-3">
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="date">{m.programs_edit_first_day_label()}</Label>
                <DateInput
                  id="date"
                  name="date"
                  defaultValue={formatDateForInput(event.startDate, timezone)}
                  onChange={day => day != null && setFirstDay(day)}
                  required
                  {...refused('date')}
                />
                {why('date')}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="lastDay">{m.programs_edit_last_day_label()}</Label>
                <DateInput
                  id="lastDay"
                  name="lastDay"
                  defaultValue={formatDateForInput(event.endDate, timezone)}
                  min={firstDay}
                  required
                  {...refused('lastDay')}
                />
                {why('lastDay')}
              </div>
            </div>
          </FormSection>
        ) : (
          <FormSection title={m.programs_edit_section_when_title()} description={m.programs_edit_section_when_body()}>
            {/* The date on its own row, the two times beside each other: the section's field column is narrow. */}
            <div className="grid grid-cols-2 items-start gap-3">
              <div className="col-span-2 flex min-w-0 flex-col gap-1.5">
                <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <Label htmlFor="date">{m.programs_edit_date_label()}</Label>
                  {origin != null && (
                    <OwnValueMark
                      own={
                        !sameInstant(event.startDate, origin.startDate) || !sameInstant(event.endDate, origin.endDate)
                      }
                      back={backTo(origin, event, timezone)}
                      target="when"
                    />
                  )}
                </span>
                <DateInput
                  id="date"
                  name="date"
                  defaultValue={formatDateForInput(event.startDate, timezone)}
                  required
                  {...refused('date')}
                />
                {why('date')}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="startTime">{m.programs_edit_start_time_label()}</Label>
                <Input
                  id="startTime"
                  name="startTime"
                  type="time"
                  defaultValue={formatTimeForInput(event.startDate, timezone)}
                  required
                  {...refused('startTime')}
                />
                {why('startTime')}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="endTime">{m.programs_edit_end_time_label()}</Label>
                <Input
                  id="endTime"
                  name="endTime"
                  type="time"
                  defaultValue={formatTimeForInput(event.endDate, timezone)}
                  required
                  {...refused('endTime')}
                />
                {why('endTime')}
              </div>
            </div>
          </FormSection>
        )}
        {fieldForm != null && (
          <EventFieldInputs
            form={fieldForm}
            errors={errors}
            markOf={origin == null ? undefined : answerMark(origin, fieldForm)}
          />
        )}
        {audienceForm != null && (
          <FormSection title={m.audience_title()} description={m.audience_event_hint()}>
            <div className="col-span-full flex flex-col gap-1.5">
              {origin?.audience != null && (
                <OwnValueMark
                  own={!sameAudience(audienceForm.value, origin.audience)}
                  back={audienceLabel(origin.audience, audienceForm.choices)}
                  target="audience"
                />
              )}
              <AudienceField
                choices={audienceForm.choices}
                defaultValue={audienceForm.value}
                errors={errors?.audience}
              />
            </div>
          </FormSection>
        )}
      </fetcher.Form>
      {changes > 0 && (
        <FormSaveBar changes={changes}>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          <SubmitButton form={FORM_ID} disabled={fetcher.state !== 'idle'}>
            {m.common_save()}
          </SubmitButton>
        </FormSaveBar>
      )}
    </>
  )
}

const sameInstant = (a: Date | string, b: Date | string) => new Date(a).getTime() === new Date(b).getTime()

/** How an answer reads beside its question: a text as it is, a person by name, none as blank. */
function answerText(field: KindField, answer: EventFieldValue | undefined, form: EventFieldFormData): string {
  if (answer == null) return ''
  if (field.type !== 'person') return answer.value
  const person = [...form.people, ...(form.named ?? [])].find(each => each.id === answer.memberId)
  return person == null ? '' : [person.firstname, person.lastname].filter(Boolean).join(' ')
}

/** Where « revenir à … » leads: « 19:00 – 20:45 », with its day when the event sits on another, « mer. 9 déc., 19:00 – … ». */
function backTo(origin: EventOrigin, event: { startDate: Date | string }, timezone: string): string {
  const hours = `${formatTimeForInput(origin.startDate, timezone)} – ${formatTimeForInput(origin.endDate, timezone)}`
  const day = formatDateForInput(origin.startDate, timezone)
  if (day === formatDateForInput(event.startDate, timezone)) return hours
  return `${formatDay(day, { weekday: 'short', day: 'numeric', month: 'short' })}, ${hours}`
}

/** Each question's mark: its answer the repetition's, or its own with « revenir à » the repetition's. */
function answerMark(origin: EventOrigin, form: EventFieldFormData) {
  return (field: KindField, answer: EventFieldValue | undefined) => {
    const inherited = origin.answers.find(each => each.fieldId === field.id)
    const own =
      (answer?.value ?? '') !== (inherited?.value ?? '') || (answer?.memberId ?? null) !== (inherited?.memberId ?? null)
    return <OwnValueMark own={own} back={answerText(field, inherited, form)} target={`field-${field.id}`} />
  }
}

/**
 * « Fait partie de « Chaque mercredi, 9:30 – 11:00 » », what a change here does, and the way to the repetition; « Faisait
 * partie de … », and no way, once the repetition changed without it.
 */
function RepetitionBanner({ origin }: { origin: EventOrigin }) {
  const title = repetitionTitle(
    {
      ...origin,
      id: origin.ruleId,
      validFrom: '',
      validUntil: null,
      ended: false,
      next: null,
      chainEnd: null,
      upcomingEvents: 0,
      ownEvents: 0,
    },
    { wholeDays: false, durationDays: 1 },
  )
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-border bg-subtle px-3.5 py-3 text-sm">
      <span className="flex min-w-60 flex-1 flex-col gap-0.5">
        <b className="font-medium">
          {origin.leftBehind
            ? m.repetitions_own_banner_left({ repetition: title })
            : m.repetitions_own_banner({ repetition: title })}
        </b>
        <span className="text-faint text-xs">
          {origin.leftBehind ? m.repetitions_own_banner_left_body() : m.repetitions_own_banner_body()}
        </span>
      </span>
      {!origin.leftBehind && (
        <Button asChild size="sm" variant="outline">
          <Link to={`/programs/repetitions/${origin.ruleId}/edit`}>{m.repetitions_own_edit()}</Link>
        </Button>
      )}
    </div>
  )
}

/** An audience in a few words, for « revenir à … »: everyone, or the groups, roles and people it names. */
function audienceLabel(audience: Audience, choices: AudienceChoices): string {
  if (!audience.restricted && namesNobody(audience)) return m.audience_everyone()
  const names = [
    ...namesOf(audience.groups, choices.groups, group => formatGroupName(group.name)),
    ...namesOf(audience.roles, choices.roles, getRoleDisplayName),
    ...namesOf(audience.members, choices.people, formatPersonName),
  ]
  return names.length === 0 ? m.audience_some() : names.join(', ')
}

/** The names of those `ids` the list holds, in their order; one no longer offered is left out. */
function namesOf<T extends { id: number }>(ids: readonly number[], list: T[], name: (each: T) => string): string[] {
  return ids.flatMap(id => {
    const found = list.find(each => each.id === id)
    return found == null ? [] : [name(found)]
  })
}
