import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { autoPicked } from '~/features/display-board/model/dynamic-choice'
import {
  TABLE_ORIENTATIONS,
  TABLE_RANGES,
  type TableConfig,
  type TableOrientation,
  type TableRange,
  type TableRowLabel,
} from '~/features/display-board/model/table-sheet'
import { parseTableConfig, TABLE_TEXT_MAX } from '~/features/display-board/schemas/dynamic-config.schema'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'
import { refusedField } from './choice-refusal'

// A « Tableau »'s content, in its form's « Contenu » section: its event type and schedule, the orientation, the row label,
// the period and the text printed under it. Fixed choices only: nothing here changes the layout's free text. Submitted with
// the form as `dynamicConfig` JSON; an incomplete choice submits `{}`, which the server refuses as unreadable.

export interface TableKindChoice {
  id: number
  name: string
  /** The duty schedules of the type, as its schedule choice offers them. */
  schedules: { id: number; name: string }[]
}

const ORIENTATION_LABEL: Record<TableOrientation, () => string> = {
  duties: m.board_table_orientation_duties,
  groups: m.board_table_orientation_groups,
}
const ORIENTATION_HINT: Record<TableOrientation, () => string> = {
  duties: m.board_table_orientation_duties_hint,
  groups: m.board_table_orientation_groups_hint,
}
const ROW_LABEL_OPTIONS: { value: TableRowLabel; label: () => string }[] = [
  { value: 'week', label: m.board_table_row_week },
  { value: 'day', label: m.board_table_row_day },
]
const RANGE_LABEL: Record<TableRange, () => string> = {
  'next-12-weeks': m.board_table_range_next,
  'service-year': m.board_table_range_service,
}

export function TableConfigFields({
  kinds,
  storedConfig,
  error,
}: {
  kinds: TableKindChoice[]
  storedConfig: unknown
  /** The refusal of the saved choice, shown on the field it concerns. */
  error?: string
}) {
  const id = useId()
  const stored = parseTableConfig(storedConfig)
  // Nothing is preselected: a type and, when it has several, a schedule are the person’s choice.
  const [kindId, setKindId] = useState(String(stored?.kindId ?? ''))
  const kind = kinds.find(each => String(each.id) === kindId)
  const schedules = kind?.schedules ?? []
  const [pickedSchedule, setPickedSchedule] = useState(String(stored?.scheduleTemplateId ?? ''))
  const schedule = autoPicked(schedules, Number(pickedSchedule) || null)
  const [orientation, setOrientation] = useState<TableOrientation>(stored?.orientation ?? 'duties')
  const [rowLabel, setRowLabel] = useState<TableRowLabel>(stored?.rowLabel ?? 'week')
  const [range, setRange] = useState<TableRange>(stored?.range ?? 'next-12-weeks')
  const [text, setText] = useState(stored?.text ?? '')

  // A refused save lands on the field still missing its choice: the type with no schedule says why.
  const shownOn = refusedField(error, {
    typeMissing: kind == null,
    scheduleMissing: schedules.length > 1 && schedule == null,
  })
  const kindError =
    shownOn === 'kind' ? (kind != null && schedules.length === 0 ? m.board_table_kind_no_schedule() : error) : undefined
  const scheduleError = shownOn === 'schedule' ? error : undefined
  useEffect(() => {
    if (shownOn) document.getElementById(`${id}-${shownOn}`)?.focus()
  }, [shownOn, id])
  const hasScheduleless = kinds.some(each => each.schedules.length === 0)

  const config: TableConfig | null =
    kind != null && schedule != null
      ? {
          kindId: kind.id,
          scheduleTemplateId: schedule.id,
          orientation,
          rowLabel,
          range,
          text,
        }
      : null

  return (
    <div className="col-span-full flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-kind`}>{m.board_table_kind_label()}</Label>
        <Select
          value={kindId}
          onValueChange={value => {
            setKindId(value)
            setPickedSchedule('')
          }}
        >
          <SelectTrigger
            id={`${id}-kind`}
            className="w-full sm:w-96"
            aria-invalid={kindError ? true : undefined}
            aria-describedby={kindError ? `${id}-kind-error` : undefined}
          >
            <SelectValue placeholder={m.board_table_kind_placeholder()} />
          </SelectTrigger>
          <SelectContent>
            {kinds.map(each => {
              // A type without a task schedule has nothing to print: it is listed, greyed, and cannot be chosen.
              const none = each.schedules.length === 0
              return (
                <SelectItem key={each.id} value={String(each.id)} disabled={none}>
                  {each.name}
                  {none && <span className="text-muted-foreground"> · {m.board_table_kind_no_schedule()}</span>}
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
        {kindError && (
          <p id={`${id}-kind-error`} role="alert" className="text-destructive m-0 text-sm">
            {kindError}
          </p>
        )}
        {hasScheduleless && (
          <Link to="/settings/templates" className="text-brand-text text-sm font-medium underline">
            {m.board_table_schedules_link()}
          </Link>
        )}
      </div>

      {schedules.length > 1 ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-schedule`}>{m.board_table_schedule_label()}</Label>
          <Select value={schedule == null ? '' : String(schedule.id)} onValueChange={setPickedSchedule}>
            <SelectTrigger
              id={`${id}-schedule`}
              className="w-full sm:w-96"
              aria-invalid={scheduleError ? true : undefined}
              aria-describedby={scheduleError ? `${id}-schedule-error` : undefined}
            >
              <SelectValue placeholder={m.board_table_schedule_placeholder()} />
            </SelectTrigger>
            <SelectContent>
              {schedules.map(each => (
                <SelectItem key={each.id} value={String(each.id)}>
                  {each.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {scheduleError && (
            <p id={`${id}-schedule-error`} role="alert" className="text-destructive m-0 text-sm">
              {m.board_table_schedule_placeholder()}
            </p>
          )}
          <p className="text-faint m-0 text-xs">{m.board_table_schedule_hint()}</p>
        </div>
      ) : (
        schedule != null && (
          <p className="text-muted-foreground m-0 text-sm">
            {m.board_table_schedule_label()} : {schedule.name}
          </p>
        )
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-orientation`}>{m.board_table_orientation_label()}</Label>
        <Select value={orientation} onValueChange={value => setOrientation(value as TableOrientation)}>
          <SelectTrigger id={`${id}-orientation`} className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TABLE_ORIENTATIONS.map(option => (
              <SelectItem key={option} value={option}>
                {ORIENTATION_LABEL[option]()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-faint m-0 text-xs">{ORIENTATION_HINT[orientation]()}</p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-row-label`}>{m.board_table_row_label_label()}</Label>
        <Select value={rowLabel} onValueChange={value => setRowLabel(value as TableRowLabel)}>
          <SelectTrigger id={`${id}-row-label`} className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROW_LABEL_OPTIONS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.label()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-range`}>{m.board_table_range_label()}</Label>
        <Select value={range} onValueChange={value => setRange(value as TableRange)}>
          <SelectTrigger id={`${id}-range`} className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TABLE_RANGES.map(option => (
              <SelectItem key={option} value={option}>
                {RANGE_LABEL[option]()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-text`}>{m.board_table_text_label()}</Label>
        <Textarea
          id={`${id}-text`}
          value={text}
          maxLength={TABLE_TEXT_MAX}
          rows={4}
          onChange={event => setText(event.currentTarget.value)}
        />
        <p className="text-faint m-0 text-xs">{m.board_table_text_hint()}</p>
      </div>

      <input type="hidden" name="dynamicConfig" value={JSON.stringify(config ?? {})} />
    </div>
  )
}
