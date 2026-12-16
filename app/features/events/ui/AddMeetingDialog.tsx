import { Loader2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useFetcher } from 'react-router'

import type { AddableKind, AddMeetingRefusal } from '~/features/events/model/attendance-adding'
import { hoursOn } from '~/features/events/model/kind-habit'
import { FIRST_MEETING_DAY } from '~/features/events/schemas/attendance-meeting.schema'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { TimeInput } from '~/shared/ui/TimeInput'

/** What the dialog opens on: a week without a meeting gives its type and day. */
export interface AddMeetingStart {
  templateId?: number
  day?: string
}

interface AddMeetingDialogProps {
  open: boolean
  onClose: () => void
  kinds: readonly AddableKind[]
  /** Today in the congregation's zone (`YYYY-MM-DD`): the latest day a meeting can be added on. */
  today: string
  start: AddMeetingStart
}

const usualHours = (kind: AddableKind | undefined, day: string) =>
  kind == null || kind.wholeDays || day === '' ? null : hoursOn(kind.rules, day)

/**
 * What the dialog says of the server's last refusal. One about hours it is not showing (the type changed meanwhile to
 * have some) goes under the type. The link to an existing meeting shows only while the type and day it was refused for
 * are still chosen (`asked` and `chosen` read `templateId/day`).
 */
function refusalShown(refusal: AddMeetingRefusal | undefined, hoursShown: boolean, asked: string, chosen: string) {
  const errors = refusal?.errors ?? {}
  const hoursError = hoursShown ? undefined : (errors.startTime ?? errors.endTime)
  return {
    errors,
    typeError: errors.templateId ?? hoursError,
    existing: asked === chosen ? refusal?.existing : undefined,
  }
}

const hoursHint = (day: string, known: boolean) =>
  day === '' ? null : known ? m.attendance_add_hours_hint() : m.attendance_add_hours_unknown()

/**
 * "Add a meeting", for whoever corrects attendance: a meeting of a counted type on a day up to today, with no schedule,
 * at its type's usual hours on that weekday (changeable), or hours to enter when it has none. Once added, the page
 * opens it beside the list to enter its counts. Key it by what it opens on.
 */
export function AddMeetingDialog({ open, onClose, kinds, today, start }: AddMeetingDialogProps) {
  const fetcher = useFetcher<AddMeetingRefusal>()
  const id = useId()
  const [templateId, setTemplateId] = useState(start.templateId ?? (kinds.length === 1 ? kinds[0]?.id : undefined))
  const [day, setDay] = useState(start.day ?? '')
  const kind = kinds.find(candidate => candidate.id === templateId)
  const [hours, setHours] = useState(() => usualHours(kind, day) ?? { startTime: '', endTime: '' })
  const known = usualHours(kind, day) != null
  const hoursShown = kind != null && !kind.wholeDays
  // The type and day the server last answered for.
  const [asked, setAsked] = useState('')
  const { errors, typeError, existing } = refusalShown(fetcher.data, hoursShown, asked, `${templateId}/${day}`)
  const busy = fetcher.state !== 'idle'

  // The type's usual hours follow the type and the day chosen; hours typed by hand are kept until then.
  function choose(next: { templateId?: number; day?: string }) {
    const nextKind = kinds.find(candidate => candidate.id === (next.templateId ?? templateId))
    const nextDay = next.day ?? day
    if (next.templateId != null) setTemplateId(next.templateId)
    if (next.day != null) setDay(next.day)
    setHours(usualHours(nextKind, nextDay) ?? { startTime: '', endTime: '' })
  }

  // Added: the action has moved the page to the meeting. Refused: the dialog stays, saying why.
  const submitted = useRef(false)
  useEffect(() => {
    if (fetcher.state !== 'idle' || !submitted.current) return
    submitted.current = false
    if (fetcher.data?.errors == null) onClose()
  }, [fetcher.state, fetcher.data, onClose])

  return (
    <Dialog open={open} onOpenChange={next => !next && !busy && onClose()}>
      <DialogContent>
        <fetcher.Form
          method="post"
          action="/attendance/meetings/new"
          className="flex flex-col gap-4"
          onSubmit={() => {
            submitted.current = true
            setAsked(`${templateId}/${day}`)
          }}
        >
          <DialogHeader>
            <DialogTitle>{m.attendance_add_title()}</DialogTitle>
            <DialogDescription>{m.attendance_add_description()}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-type`}>{m.attendance_add_type()}</Label>
            <Select
              name="templateId"
              value={templateId == null ? '' : String(templateId)}
              onValueChange={value => choose({ templateId: Number(value) })}
            >
              <SelectTrigger
                id={`${id}-type`}
                className="w-full"
                aria-invalid={typeError != null}
                aria-describedby={typeError ? `${id}-type-error` : undefined}
              >
                <SelectValue placeholder={m.attendance_add_type_placeholder()} />
              </SelectTrigger>
              <SelectContent>
                {kinds.map(candidate => (
                  <SelectItem key={candidate.id} value={String(candidate.id)}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError id={`${id}-type-error`} messages={typeError ? [typeError] : null} />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-day`}>{m.attendance_add_day()}</Label>
            <DateInput
              id={`${id}-day`}
              name="day"
              value={day || null}
              min={FIRST_MEETING_DAY}
              max={today}
              onChange={next => choose({ day: next ?? '' })}
              aria-invalid={errors.day != null}
              aria-describedby={errors.day ? `${id}-day-error` : undefined}
            />
            <FieldError id={`${id}-day-error`} messages={errors.day ? [errors.day] : null} />
            {existing != null && (
              <Link to={existing} onClick={onClose} className="text-brand-text text-sm underline">
                {m.attendance_add_open_existing()}
              </Link>
            )}
          </div>

          {hoursShown && (
            <HoursFields id={id} hours={hours} onChange={setHours} errors={errors} hint={hoursHint(day, known)} />
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" disabled={busy || templateId == null || day === ''}>
              {busy && <Loader2 className="animate-spin" />}
              {m.attendance_add_submit()}
            </Button>
          </DialogFooter>
        </fetcher.Form>
      </DialogContent>
    </Dialog>
  )
}

type Hours = { startTime: string; endTime: string }

interface HoursFieldsProps {
  id: string
  hours: Hours
  onChange: (update: (current: Hours) => Hours) => void
  errors: AddMeetingRefusal['errors']
  /** Whether the hours are the type's usual ones, once a day is chosen. */
  hint: string | null
}

function HoursFields({ id, hours, onChange, errors, hint }: HoursFieldsProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-2 gap-3">
        {(['startTime', 'endTime'] as const).map(field => (
          <div key={field} className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-${field}`}>
              {field === 'startTime' ? m.attendance_add_start() : m.attendance_add_end()}
            </Label>
            <TimeInput
              id={`${id}-${field}`}
              name={field}
              value={hours[field] || null}
              onChange={next => onChange(current => ({ ...current, [field]: next ?? '' }))}
              aria-invalid={errors[field] != null}
              aria-describedby={errors[field] ? `${id}-${field}-error` : hint ? `${id}-hours-hint` : undefined}
            />
            <FieldError id={`${id}-${field}-error`} messages={errors[field] ? [errors[field]] : null} />
          </div>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hours-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </div>
  )
}
