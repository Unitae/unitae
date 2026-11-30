import { type Ref, useState } from 'react'
import type { useFetcher } from 'react-router'
import { dayLabel, MAX_KIND_DAYS, MAX_WEEKLY_KIND_DAYS, parseAttendanceKind } from '~/features/events'
import { AttendanceKindField } from '~/features/settings/ui/AttendanceKindField'
import * as m from '~/i18n/paraglide/messages'
import { ColorSwatches } from '~/shared/ui/ColorSwatches'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { cn } from '~/shared/utils/utils'

const NONE = 'none'
const WEEK = [1, 2, 3, 4, 5, 6, 0]

export interface TemplateInfo {
  name: string
  weekDay: number | null
  startTime: string
  endTime: string
  color: string
  attendanceKind: string
  /** The type's own responsible (D54). */
  responsibleRoleId: number | null
  /** Its events last whole days, this many by default (D14, D59). */
  wholeDays: boolean
  durationDays: number
}

interface TemplateInfoFieldsProps {
  template: TemplateInfo
  /** A built-in template: only its colour. */
  builtIn: boolean
  /** A template manager: how its meetings count in attendance, and where its responsibles are set. */
  manager: boolean
  editable: boolean
  fetcher: ReturnType<typeof useFetcher>
  /** The roles the type's responsible may be. */
  roles: { id: number; label: string }[]
  /** A stored responsible the list no longer offers: shown as it is, kept unless another is picked. */
  storedRole?: { id: number; label: string } | null
}

/**
 * A type's name, day, length or hours, colour and attendance as a form of their own: the side panel of « Types
 * d’évènement » draws its save (6b-2b), and `typeId` names the type the list's action writes.
 */
export function TemplateInfoFields({
  formId,
  formRef,
  typeId,
  template,
  builtIn,
  manager,
  editable,
  fetcher,
  roles,
  storedRole,
}: TemplateInfoFieldsProps & {
  formId: string
  formRef: Ref<HTMLFormElement>
  typeId?: number
}) {
  const [color, setColor] = useState(template.color)
  // Whole days have no hours: the hours give way to the number of days.
  const [wholeDays, setWholeDays] = useState(template.wholeDays)
  // What the days depend on, as picked: 7 at most for a type coming back every week, and a counted type lasts one day
  // (D23), so a single event of it can't be extended either.
  const [weekDay, setWeekDay] = useState(template.weekDay == null ? NONE : String(template.weekDay))
  const [counted, setCounted] = useState(parseAttendanceKind(template.attendanceKind) !== 'none')
  return (
    <fetcher.Form id={formId} ref={formRef} method="post" className="@container flex flex-col gap-4">
      <input type="hidden" name="intent" value="update-template" />
      {typeId != null && <input type="hidden" name="typeId" value={typeId} />}
      {!builtIn && (
        <div className="grid grid-cols-2 items-end gap-3 @xl:grid-cols-[minmax(200px,2fr)_repeat(3,minmax(110px,1fr))]">
          <div className="col-span-2 flex flex-col gap-1.5 @xl:col-span-1">
            <Label htmlFor="template-name">{m.common_name()}</Label>
            <Input id="template-name" name="name" defaultValue={template.name} required disabled={!editable} />
          </div>
          <div className="col-span-2 flex min-w-0 flex-col gap-1.5 @md:col-span-1">
            <Label htmlFor="template-weekday">{m.settings_template_edit_weekday_label()}</Label>
            <Select name="weekDay" value={weekDay} onValueChange={setWeekDay} disabled={!editable}>
              <SelectTrigger id="template-weekday" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{m.settings_templates_one_time()}</SelectItem>
                {WEEK.map(day => (
                  <SelectItem key={day} value={String(day)}>
                    {dayLabel(day)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!wholeDays && (
            <>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="template-start">{m.settings_template_edit_start_time_label()}</Label>
                <Input
                  id="template-start"
                  name="startTime"
                  type="time"
                  defaultValue={template.startTime}
                  required
                  disabled={!editable}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="template-end">{m.settings_template_edit_end_time_label()}</Label>
                <Input
                  id="template-end"
                  name="endTime"
                  type="time"
                  defaultValue={template.endTime}
                  required
                  disabled={!editable}
                />
              </div>
            </>
          )}
        </div>
      )}
      {!builtIn && (
        <DurationField
          wholeDays={wholeDays}
          onWholeDaysChange={setWholeDays}
          durationDays={template.durationDays}
          maxDays={counted ? 1 : weekDay === NONE ? MAX_KIND_DAYS : MAX_WEEKLY_KIND_DAYS}
          counted={counted}
          disabled={!editable}
        />
      )}
      <div className="flex flex-col gap-1.5">
        <span className="font-medium text-sm">{m.settings_template_edit_color_label()}</span>
        {editable ? (
          <ColorSwatches
            label={m.settings_template_edit_color_label()}
            name="color"
            value={color}
            onChange={setColor}
          />
        ) : (
          <span aria-hidden="true" className="size-5 rounded-full" style={{ backgroundColor: template.color }} />
        )}
        <p className="text-faint text-xs">{m.settings_template_color_hint()}</p>
      </div>
      {manager && !builtIn && (
        <div className="grid gap-3 @md:grid-cols-2">
          <AttendanceKindField
            value={parseAttendanceKind(template.attendanceKind)}
            onValueChange={kind => setCounted(kind !== 'none')}
          />
        </div>
      )}
      {manager && !builtIn && (
        <TypeResponsibleField template={template} roles={roles} storedRole={storedRole ?? null} />
      )}
    </fetcher.Form>
  )
}

/** The type's own responsible (D54): its events', never its schedules'. « none » is what the action reads as no one. */
function TypeResponsibleField({
  template,
  roles,
  storedRole,
}: {
  template: TemplateInfo
  roles: { id: number; label: string }[]
  storedRole: { id: number; label: string } | null
}) {
  const saved = template.responsibleRoleId == null ? NONE : String(template.responsibleRoleId)
  // Sent from a hidden input, blank while unchanged (the action leaves it alone): a stored role the list does not
  // offer is never lost.
  const [role, setRole] = useState(saved)
  return (
    <div className="flex flex-col gap-1.5 border-t pt-4">
      <input type="hidden" name="responsibleRoleId" value={role === saved ? '' : role} />
      <Label htmlFor="template-responsible">{m.settings_template_responsible()}</Label>
      <Select value={role} onValueChange={setRole}>
        <SelectTrigger id="template-responsible" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{m.settings_template_responsible_none()}</SelectItem>
          {/* A stored role no one may pick any more shows as it is, kept unless another is picked. */}
          {storedRole && (
            <SelectItem value={String(storedRole.id)} disabled>
              {storedRole.label}
            </SelectItem>
          )}
          {roles.map(each => (
            <SelectItem key={each.id} value={String(each.id)}>
              {each.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-faint text-xs">{m.settings_template_responsible_hint()}</p>
    </div>
  )
}

/**
 * Its length (D14, D59): a moment in the day, or whole days with a default number a single event may extend: 7 at most
 * for a type coming back every week; one for a type counted in attendance, whose events stay one day too (D23).
 */
function DurationField({
  wholeDays,
  onWholeDaysChange,
  durationDays,
  maxDays,
  counted,
  disabled,
}: {
  wholeDays: boolean
  onWholeDaysChange: (wholeDays: boolean) => void
  durationDays: number
  /** 1 for a type counted in attendance (D23), 7 for one coming back every week, which fits in its week. */
  maxDays: number
  /** Counted in attendance: one day, its events too, so no word of extending one. */
  counted: boolean
  disabled: boolean
}) {
  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0" disabled={disabled}>
      <legend className="mb-1.5 font-medium text-sm">{m.settings_template_duration()}</legend>
      <RadioGroup
        name="wholeDays"
        value={String(wholeDays)}
        onValueChange={value => onWholeDaysChange(value === 'true')}
        aria-label={m.settings_template_duration()}
        className="gap-1.5"
      >
        {[
          {
            value: 'false',
            label: m.settings_template_duration_moment(),
            hint: m.settings_template_duration_moment_hint(),
          },
          {
            value: 'true',
            label: m.settings_template_duration_whole(),
            hint: m.settings_template_duration_whole_hint(),
          },
        ].map(choice => (
          <label
            key={choice.value}
            htmlFor={`template-duration-${choice.value}`}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2.5 transition-colors duration-(--u-duration-fast) hover:bg-hover',
              'has-[[data-state=checked]]:border-brand has-[[data-state=checked]]:bg-brand-soft',
            )}
          >
            <RadioGroupItem id={`template-duration-${choice.value}`} value={choice.value} className="mt-0.5" />
            <span className="flex flex-1 flex-col gap-0.5">
              <span className="font-medium text-sm">{choice.label}</span>
              <span className="text-muted-foreground text-sm">{choice.hint}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {wholeDays && (
        <div className="flex max-w-40 flex-col gap-1.5 pt-1.5">
          <Label htmlFor="template-days">{m.settings_template_duration_count()}</Label>
          <Input
            id="template-days"
            name="durationDays"
            type="number"
            min={1}
            max={maxDays}
            defaultValue={durationDays}
            required
          />
          {!counted && <p className="text-faint text-xs">{m.settings_template_duration_count_hint()}</p>}
        </div>
      )}
    </fieldset>
  )
}
