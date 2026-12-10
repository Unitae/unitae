import { type ReactNode, type Ref, useState } from 'react'
import type { useFetcher } from 'react-router'
import {
  AttendanceKind,
  type Audience,
  type AudienceChoices,
  AudienceField,
  countsInAverages,
  MAX_KIND_DAYS,
  parseAttendanceKind,
} from '~/features/events'
import { AttendanceKindField } from '~/features/settings/ui/AttendanceKindField'
import * as m from '~/i18n/paraglide/messages'
import { ColorSwatches } from '~/shared/ui/ColorSwatches'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Switch } from '~/shared/ui/switch'
import { cn } from '~/shared/utils/utils'

const NONE = 'none'

export interface TemplateInfo {
  name: string
  color: string
  attendanceKind: string
  /** The type's own responsible. */
  responsibleRoleId: number | null
  /** Its events last whole days, this many by default. */
  wholeDays: boolean
  durationDays: number
  /** A midweek type proposes its workbook on creation. */
  proposesWorkbook: boolean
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
  /** Under its length: when it takes place, which its repetitions say. */
  afterLength?: ReactNode
  /** Who its new events are for by default; none on a built-in type. */
  audience?: { value: Audience; choices: AudienceChoices } | null
}

/**
 * A type's name, length, colour and attendance as a form of their own: the side panel of « Types
 * d’évènement » draws its save, and `typeId` names the type the list's action writes.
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
  afterLength,
  audience,
}: TemplateInfoFieldsProps & {
  formId: string
  formRef: Ref<HTMLFormElement>
  typeId?: number
}) {
  const [color, setColor] = useState(template.color)
  const [wholeDays, setWholeDays] = useState(template.wholeDays)
  // The workbook switch is offered on a midweek type only, whichever kind the form picks.
  const [midweek, setMidweek] = useState(parseAttendanceKind(template.attendanceKind) === AttendanceKind.Midweek)
  const [proposes, setProposes] = useState(template.proposesWorkbook)
  // A counted type lasts one day, so a single event of it can't be extended either.
  const [counted, setCounted] = useState(parseAttendanceKind(template.attendanceKind) !== 'none')
  // Counted for the averages, its events are for everyone: « Certains seulement » is not offered.
  const [averaged, setAveraged] = useState(countsInAverages(parseAttendanceKind(template.attendanceKind)))
  return (
    <fetcher.Form id={formId} ref={formRef} method="post" className="@container flex flex-col gap-4">
      <input type="hidden" name="intent" value="update-template" />
      {typeId != null && <input type="hidden" name="typeId" value={typeId} />}
      {!builtIn && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="template-name">{m.common_name()}</Label>
          <Input id="template-name" name="name" defaultValue={template.name} required disabled={!editable} />
        </div>
      )}
      {!builtIn && (
        <DurationField
          wholeDays={wholeDays}
          onWholeDaysChange={setWholeDays}
          durationDays={template.durationDays}
          maxDays={counted ? 1 : MAX_KIND_DAYS}
          counted={counted}
          disabled={!editable}
        />
      )}
      {afterLength}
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
            onValueChange={kind => {
              setCounted(kind !== 'none')
              setAveraged(countsInAverages(kind))
              setMidweek(kind === AttendanceKind.Midweek)
            }}
          />
        </div>
      )}
      {!builtIn && midweek && (
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <Label htmlFor="template-proposes-workbook">{m.settings_template_proposes_workbook()}</Label>
            <p className="text-faint text-xs">{m.settings_template_proposes_workbook_hint()}</p>
          </div>
          {/* Sent as it stands, so an unchecked switch reads as « no », never as « left out ». */}
          <input type="hidden" name="proposesWorkbook" value={String(proposes)} />
          <Switch
            id="template-proposes-workbook"
            checked={proposes}
            onCheckedChange={setProposes}
            disabled={!editable}
          />
        </div>
      )}
      {manager && !builtIn && (
        <TypeResponsibleField template={template} roles={roles} storedRole={storedRole ?? null} />
      )}
      {!builtIn && audience != null && (
        <div className="flex flex-col gap-1.5 border-t pt-4">
          <span className="font-medium text-sm">{m.audience_title()}</span>
          <p className="m-0 text-faint text-xs">{m.audience_kind_hint()}</p>
          <AudienceField choices={audience.choices} defaultValue={audience.value} counted={averaged} />
        </div>
      )}
    </fetcher.Form>
  )
}

/** The type's own responsible: its events', never its schedules'. « none » is what the action reads as no one. */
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
 * Its length: a moment in the day, or whole days with a default number a single event may extend: 7 at most
 * for a type coming back every week; one for a type counted in attendance, whose events stay one day too.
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
  /** 1 for a type counted in attendance, 7 for one coming back every week, which fits in its week. */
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
