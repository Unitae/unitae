import { useId, useState } from 'react'
import type { EventsListConfig, EventsListHorizon } from '~/features/display-board/model/events-list-sheet'
import { EVENTS_LIST_TEXT_MAX, parseEventsListConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import * as m from '~/i18n/paraglide/messages'
import { Checkbox } from '~/shared/ui/checkbox'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'

// A « Liste d’évènements »'s content, in its form's « Contenu » section: the event kinds it lists, how far ahead, and
// the text printed under it. Submitted with the form as `dynamicConfig` JSON; a document saved before opens with what
// it showed.

const HORIZON_OPTIONS: { value: string; label: () => string }[] = [
  { value: '3', label: m.board_events_list_horizon_3 },
  { value: '6', label: m.board_events_list_horizon_6 },
  { value: '12', label: m.board_events_list_horizon_12 },
  { value: 'all', label: m.board_events_list_horizon_all },
]

export function EventsListConfigFields({
  kinds,
  storedConfig,
}: {
  kinds: { id: number; name: string }[]
  storedConfig: unknown
}) {
  const id = useId()
  const stored = parseEventsListConfig(storedConfig)
  const [chosen, setChosen] = useState<number[]>(stored?.kinds ?? [])
  const [horizon, setHorizon] = useState<string>(String(stored?.horizon ?? 12))
  const [text, setText] = useState(stored?.text ?? '')
  const [showHours, setShowHours] = useState(stored?.showHours ?? true)

  const config: EventsListConfig = {
    // In the order the kinds are listed, whatever the order they were ticked in.
    kinds: kinds.filter(kind => chosen.includes(kind.id)).map(kind => kind.id),
    horizon: (horizon === 'all' ? 'all' : Number(horizon)) as EventsListHorizon,
    showHours,
    text,
  }

  return (
    <div className="col-span-full flex flex-col gap-6">
      <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-2 text-sm font-medium">{m.board_events_list_kinds_title()}</legend>
        {kinds.map(kind => {
          const inputId = `${id}-kind-${kind.id}`
          return (
            <div key={kind.id} className="flex min-h-11 items-center gap-3 text-sm">
              <Checkbox
                id={inputId}
                checked={chosen.includes(kind.id)}
                onCheckedChange={checked =>
                  setChosen(prev => (checked === true ? [...prev, kind.id] : prev.filter(each => each !== kind.id)))
                }
              />
              <label htmlFor={inputId} className="flex min-h-11 flex-1 items-center">
                {kind.name}
              </label>
            </div>
          )
        })}
        {chosen.length === 0 && <p className="text-warning-text m-0 text-xs">{m.board_events_list_kinds_empty()}</p>}
      </fieldset>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-horizon`}>{m.board_events_list_horizon_label()}</Label>
        <Select value={horizon} onValueChange={setHorizon}>
          <SelectTrigger id={`${id}-horizon`} className="w-full sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HORIZON_OPTIONS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.label()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox id={`${id}-hours`} checked={showHours} onCheckedChange={checked => setShowHours(checked === true)} />
        <label htmlFor={`${id}-hours`} className="flex min-h-11 flex-1 items-center">
          {m.board_events_list_show_hours()}
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-text`}>{m.board_events_list_text_label()}</Label>
        <Textarea
          id={`${id}-text`}
          value={text}
          maxLength={EVENTS_LIST_TEXT_MAX}
          rows={4}
          onChange={event => setText(event.currentTarget.value)}
        />
        <p className="text-faint m-0 text-xs">{m.board_events_list_text_hint()}</p>
      </div>

      <input type="hidden" name="dynamicConfig" value={JSON.stringify(config)} />
    </div>
  )
}
