import { useId, useState } from 'react'
import { Link } from 'react-router'
import {
  EVENTS_LIST_TEXT_MAX,
  parseWeekConfig,
  type WeekDynamicConfig,
} from '~/features/display-board/schemas/dynamic-config.schema'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'
import { partLabel } from './week-agenda-text'

// The « Agenda hebdomadaire »'s content, in its form's « Contenu » section: its event type, the horizon of the changes to
// come, the duty schedule the conductors come from, the text printed under the grid, and the fixed parts of the day
// (read only). The displayed fields are set on the type, with a link. Submitted with the form as `dynamicConfig` JSON.

interface WeekKindChoice {
  id: number
  name: string
  duties?: { id: number; name: string | null }[]
}

export function WeekAgendaConfigFields({ kinds, storedConfig }: { kinds: WeekKindChoice[]; storedConfig: unknown }) {
  const id = useId()
  const stored = parseWeekConfig(storedConfig)
  const [kind, setKind] = useState<string>(String(stored?.kind ?? kinds[0]?.id ?? ''))
  const [horizon, setHorizon] = useState<string>(String(stored?.horizon ?? 8))
  const chosen = kinds.find(each => String(each.id) === kind)
  const [duty, setDuty] = useState<string>(String(stored?.dutyTemplateId ?? ''))
  const [text, setText] = useState(stored?.text ?? '')
  const dutyChoice = (chosen?.duties ?? []).find(each => String(each.id) === duty) ?? (chosen?.duties ?? [])[0] ?? null

  const config: WeekDynamicConfig | null = chosen
    ? {
        kind: chosen.id,
        horizon: horizon === '4' ? 4 : 8,
        dutyTemplateId: dutyChoice?.id ?? null,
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
            setDuty('')
          }}
        >
          <SelectTrigger id={`${id}-kind`} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kinds.map(each => (
              <SelectItem key={each.id} value={String(each.id)}>
                {each.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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

      {chosen && (chosen.duties ?? []).length > 0 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-duty`}>{m.board_week_duty_label()}</Label>
          <Select value={dutyChoice == null ? '' : String(dutyChoice.id)} onValueChange={setDuty}>
            <SelectTrigger id={`${id}-duty`} className="w-full sm:w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(chosen.duties ?? []).map(each => (
                <SelectItem key={each.id} value={String(each.id)}>
                  {each.name ?? m.board_week_duty_fallback()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label>{m.board_week_fields_label()}</Label>
        <p className="text-muted-foreground m-0 text-sm">{m.board_week_fields_hint()}</p>
        {chosen && (
          <Link to="/settings/templates" className="text-accent-text text-sm font-medium underline">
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
        <p className="text-faint m-0 text-xs">{m.board_week_text_hint()}</p>
      </div>

      <input type="hidden" name="dynamicConfig" value={config == null ? '' : JSON.stringify(config)} />
    </div>
  )
}
