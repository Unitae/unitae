import { useId, useState } from 'react'
import {
  initialSelection,
  type KindChoices,
  type ProgrammeSelection,
  type ScheduleChoice,
  selectionConfig,
} from '~/features/display-board/model/programme-selection'
import * as m from '~/i18n/paraglide/messages'
import { Checkbox } from '~/shared/ui/checkbox'

// A programme's content, in its form's « Contenu » section (6c, design « TourA-Tableau-Programme », user 2026-11-29):
// per event type, whether the document shows it and which of its schedules — those of its templates, and those added
// by hand to some meetings, by name. One event after the other, by date. Submitted with the form as `dynamicConfig`
// JSON, always in 6c's shape: a document saved before opens with what it showed ticked.

type ConfigKind = KindChoices & { name: string }

/** A choice's title: its own, or an unnamed template's by its sort (the programme takes its type's name). */
function titleOf(choice: ScheduleChoice, kind: ConfigKind) {
  if (choice.title != null) return choice.title
  return choice.sort === 'programme' ? kind.name : m.board_programme_services_title()
}

/** Its sort, then why it is offered: suggested by the type, used by its meetings, or added to them by hand. */
function detailOf(choice: ScheduleChoice) {
  const sort = choice.sort === 'programme' ? m.programs_schedule_kind_programme() : m.programs_schedule_kind_duty()
  const why = choice.suggested
    ? m.board_programme_suggested()
    : choice.meetings === 0
      ? m.board_programme_no_coming()
      : choice.templateId != null
        ? m.board_programme_used_by({ count: choice.meetings })
        : m.board_programme_by_hand({ count: choice.meetings })
  return `${sort} · ${why}`
}

export function ProgrammeConfigFields({
  templates,
  storedConfig,
  onChange,
}: {
  templates: ConfigKind[]
  storedConfig: unknown
  onChange: () => void
}) {
  const id = useId()
  const [selection, setSelection] = useState<ProgrammeSelection>(() => initialSelection(storedConfig, templates))

  function update(kindId: number, patch: Partial<ProgrammeSelection[number]>) {
    setSelection(prev => ({ ...prev, [kindId]: { ...(prev[kindId] ?? { on: false, keys: [] }), ...patch } }))
    onChange()
  }

  function toggle(kindId: number, key: string, on: boolean) {
    const keys = selection[kindId]?.keys ?? []
    update(kindId, { keys: on ? [...keys, key] : keys.filter(each => each !== key) })
  }

  return (
    <div className="col-span-full flex flex-col gap-3">
      {templates.map(kind => {
        const state = selection[kind.id] ?? { on: false, keys: [] }
        const heading = `${id}-kind-${kind.id}`
        return (
          <fieldset key={kind.id} aria-labelledby={heading} className="border-border m-0 rounded-lg border p-0">
            <div className="border-border flex min-h-11 items-center gap-3 border-b px-3 py-2 text-sm">
              <Checkbox
                checked={state.on}
                aria-label={m.board_programme_show_kind({ type: kind.name })}
                onCheckedChange={checked => update(kind.id, { on: checked === true })}
              />
              <span id={heading} className="flex-1 font-medium">
                {kind.name}
              </span>
            </div>
            {kind.schedules.length === 0 ? (
              <p className="text-faint m-0 px-3 py-2 pl-10 text-xs">{m.board_programme_nothing_offered()}</p>
            ) : (
              kind.schedules.map(choice => {
                const inputId = `${id}-${kind.id}-${choice.key}`
                return (
                  <div key={choice.key} className="flex min-h-11 items-start gap-3 px-3 py-2 pl-10 text-sm">
                    <Checkbox
                      id={inputId}
                      className="mt-0.5"
                      checked={state.keys.includes(choice.key)}
                      disabled={!state.on}
                      onCheckedChange={checked => toggle(kind.id, choice.key, checked === true)}
                    />
                    <label htmlFor={inputId} className="flex flex-col">
                      <span>{titleOf(choice, kind)}</span>
                      <span className="text-faint text-xs">{detailOf(choice)}</span>
                    </label>
                  </div>
                )
              })
            )}
            {!state.on && <p className="text-faint m-0 px-3 pb-2.5 pl-10 text-xs">{m.board_programme_kind_off()}</p>}
          </fieldset>
        )
      })}

      <p className="text-muted-foreground m-0 text-sm">{m.board_programme_layout()}</p>

      <input type="hidden" name="dynamicConfig" value={JSON.stringify(selectionConfig(selection, templates))} />
    </div>
  )
}
