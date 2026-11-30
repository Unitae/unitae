import { FormSection } from '@unitae/ui'
import { useEffect, useState } from 'react'
import type { useFetcher } from 'react-router'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { formatDateForInput, formatTimeForInput } from '~/shared/utils/event-time'
import { type EventFieldFormData, EventFieldInputs } from './EventFieldInputs'

type FormReply = { error?: Record<string, string[]> }

const FORM_ID = 'event-info-form'

interface EventInfoPanelProps {
  /** `allDay`: whole days, a first and a last day with no hours (D14, D59). */
  event: { name: string; startDate: Date | string; endDate: Date | string; allDay?: boolean }
  timezone: string
  fetcher: ReturnType<typeof useFetcher>
  /** Whether the fields hold changes not saved yet: the page guards leaving and makes room for the save bar. */
  onDirtyChange: (dirty: boolean) => void
  /** Its kind's questions and its answers (D15, D60). */
  fieldForm?: EventFieldFormData
}

/**
 * « Modifier la réunion »: the meeting's name, date and times, as Réglages lays a form out (a section per subject, the
 * save bar with the number of changes once something changed). Its schedules have their own page each (D38).
 */
export function EventInfoPanel(props: EventInfoPanelProps) {
  const [version, setVersion] = useState(0)
  const { event } = props
  // A new starting point after « Annuler », and once a save brings the saved values back.
  const answers = JSON.stringify(props.fieldForm?.answers ?? [])
  const key = `${version}|${event.name}|${String(event.startDate)}|${String(event.endDate)}|${answers}`
  return <EventInfoForm key={key} {...props} onCancel={() => setVersion(current => current + 1)} />
}

function EventInfoForm({
  event,
  timezone,
  fetcher,
  onDirtyChange,
  onCancel,
  fieldForm,
}: EventInfoPanelProps & { onCancel: () => void }) {
  const { ref, changes } = useFormChanges()
  useEffect(() => onDirtyChange(changes > 0), [changes, onDirtyChange])
  const errors = (fetcher.data as FormReply | undefined)?.error
  // The last day never before the first (D59): the calendar offers none earlier.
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
      <fetcher.Form id={FORM_ID} ref={ref} method="post" className="flex flex-col">
        <input type="hidden" name="intent" value="update-event" />
        <FormSection title={m.programs_edit_section_name_title()} description={m.programs_edit_section_name_body()}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="name">{m.common_name()}</Label>
            <Input id="name" name="name" defaultValue={event.name} required />
          </div>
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
                <Label htmlFor="date">{m.programs_edit_date_label()}</Label>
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
        {fieldForm != null && <EventFieldInputs form={fieldForm} errors={errors} />}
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
