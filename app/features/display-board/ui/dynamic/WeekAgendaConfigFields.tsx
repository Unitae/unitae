import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { autoPicked } from '~/features/display-board/model/dynamic-choice'
import {
  EVENTS_LIST_TEXT_MAX,
  parseWeekConfig,
  type WeekDynamicConfig,
} from '~/features/display-board/schemas/dynamic-config.schema'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'
import { refusedField } from './choice-refusal'
import { partLabel } from './week-agenda-text'

// The « Agenda hebdomadaire »'s content, in its form's « Contenu » section: its event type, the horizon of the changes to
// come, the duty schedule the conductors come from, the text printed under the grid, and the fixed parts of the day
// (read only). The displayed fields are set on the type, with a link. Submitted with the form as `dynamicConfig` JSON.
// Nothing is preselected: the type is the person's choice, and so is the schedule when the type has several.

interface WeekKindChoice {
  id: number
  name: string
  duties?: { id: number; name: string | null }[]
}

export function WeekAgendaConfigFields({
  kinds,
  storedConfig,
  error,
}: {
  kinds: WeekKindChoice[]
  storedConfig: unknown
  /** The refusal of the saved choice, shown on the field it concerns. */
  error?: string
}) {
  const id = useId()
  const stored = parseWeekConfig(storedConfig)
  const [kind, setKind] = useState<string>(String(stored?.kind ?? ''))
  const [horizon, setHorizon] = useState<string>(String(stored?.horizon ?? 8))
  const chosen = kinds.find(each => String(each.id) === kind)
  const duties = chosen?.duties ?? []
  const [pickedDuty, setPickedDuty] = useState<string>(String(stored?.dutyTemplateId ?? ''))
  const [text, setText] = useState(stored?.text ?? '')
  const duty = autoPicked(duties, Number(pickedDuty) || null)

  // A refused save is brought to the field it concerns: the type, else the schedule when several are offered.
  const shownOn = refusedField(error, {
    typeMissing: chosen == null,
    scheduleMissing: duties.length > 1 && duty == null,
  })
  const kindError = shownOn === 'kind' ? error : undefined
  const dutyError = shownOn === 'schedule' ? error : undefined
  useEffect(() => {
    if (shownOn) document.getElementById(`${id}-${shownOn === 'schedule' ? 'duty' : 'kind'}`)?.focus()
  }, [shownOn, id])

  // Chosen with no duty in it: the grid still reads, with no name in its cells.
  const config: WeekDynamicConfig | null =
    chosen != null && (duties.length <= 1 || duty != null)
      ? {
          kind: chosen.id,
          horizon: horizon === '4' ? 4 : 8,
          dutyTemplateId: duty?.id ?? null,
          text,
        }
      : null

  return (
    <div className="col-span-full flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-kind`}>{m.board_week_kind_label()}</Label>
        <p className="text-muted-foreground m-0 text-xs">{m.board_week_kind_description()}</p>
        <Select
          value={kind}
          onValueChange={value => {
            setKind(value)
            setPickedDuty('')
          }}
        >
          <SelectTrigger
            id={`${id}-kind`}
            className="w-full sm:w-80"
            aria-invalid={kindError ? true : undefined}
            aria-describedby={kindError ? `${id}-kind-error` : undefined}
          >
            <SelectValue placeholder={m.board_week_kind_placeholder()} />
          </SelectTrigger>
          <SelectContent>
            {kinds.map(each => (
              <SelectItem key={each.id} value={String(each.id)}>
                {each.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {kindError && (
          <p id={`${id}-kind-error`} role="alert" className="text-destructive m-0 text-sm">
            {kindError}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label>{m.board_week_parts_label()}</Label>
        <p className="text-muted-foreground m-0 text-sm">
          {[partLabel('morning'), partLabel('noon'), partLabel('afternoon'), partLabel('evening')].join(' · ')}
        </p>
        <p className="text-faint m-0 text-xs">{m.board_week_parts_hint()}</p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-horizon`}>{m.board_week_horizon_label()}</Label>
        <Select value={horizon} onValueChange={setHorizon}>
          <SelectTrigger id={`${id}-horizon`} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="4">{m.board_week_horizon_4()}</SelectItem>
            <SelectItem value="8">{m.board_week_horizon_8()}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {chosen != null && duties.length > 1 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-duty`}>{m.board_week_duty_label()}</Label>
          <p className="text-muted-foreground m-0 text-xs">{m.board_week_duty_help()}</p>
          <Select value={duty == null ? '' : String(duty.id)} onValueChange={setPickedDuty}>
            <SelectTrigger
              id={`${id}-duty`}
              className="w-full sm:w-80"
              aria-invalid={dutyError ? true : undefined}
              aria-describedby={dutyError ? `${id}-duty-error` : undefined}
            >
              <SelectValue placeholder={m.board_week_duty_placeholder()} />
            </SelectTrigger>
            <SelectContent>
              {duties.map(each => (
                <SelectItem key={each.id} value={String(each.id)}>
                  {each.name ?? chosen.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {dutyError && (
            <p id={`${id}-duty-error`} role="alert" className="text-destructive m-0 text-sm">
              {m.board_week_duty_placeholder()}
            </p>
          )}
        </div>
      )}

      {chosen != null && duties.length === 1 && (
        <p className="text-muted-foreground m-0 text-sm">
          {m.board_week_duty_label()} : {duties[0].name ?? chosen.name}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Label>{m.board_week_fields_label()}</Label>
        <p className="text-muted-foreground m-0 text-sm">{m.board_week_fields_hint()}</p>
        {chosen && (
          <Link to="/settings/templates" className="text-brand-text text-sm font-medium underline">
            {m.board_week_fields_link()}
          </Link>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-text`}>{m.board_week_text_label()}</Label>
        <Textarea
          id={`${id}-text`}
          value={text}
          maxLength={EVENTS_LIST_TEXT_MAX}
          rows={4}
          onChange={event => setText(event.currentTarget.value)}
        />
      </div>

      <input type="hidden" name="dynamicConfig" value={config == null ? '' : JSON.stringify(config)} />
    </div>
  )
}
