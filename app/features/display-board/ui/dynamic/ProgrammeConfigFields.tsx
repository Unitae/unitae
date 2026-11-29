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
import { cn } from '~/shared/utils/utils'

// A programme's content, in its form's « Contenu » section (6c, design « TourA-Tableau-Programme », user 2026-11-29):
// per event type, whether the document shows it and which of its schedules — those of its templates, and those made
// without one, by name or by key. One event after the other, by date. Submitted with the form as `dynamicConfig` JSON,
// always in 6c's shape: a document saved before opens with what it showed ticked.

type ConfigKind = KindChoices & { name: string }

/** A choice's title: its own, or an unnamed one's by its sort (the programme takes its type's name). */
function titleOf(choice: ScheduleChoice, kind: ConfigKind) {
  if (choice.title != null) return choice.title
  return choice.sort === 'programme' ? kind.name : m.board_programme_services_title()
}

/** Its sort, then why it is offered: suggested by the type, used by its meetings, made without a template. */
function detailOf(choice: ScheduleChoice) {
  const sort = choice.sort === 'programme' ? m.programs_schedule_kind_programme() : m.programs_schedule_kind_duty()
  return `${sort} · ${whyOf(choice)}`
}

function whyOf(choice: ScheduleChoice) {
  if (choice.suggested) return m.board_programme_suggested()
  if (choice.meetings === 0) {
    return choice.drafts > 0 ? m.board_programme_in_draft({ count: choice.drafts }) : m.board_programme_no_coming()
  }
  if (choice.templateId != null) return m.board_programme_used_by({ count: choice.meetings })
  if (choice.name != null) return m.board_programme_by_hand({ count: choice.meetings })
  return m.board_programme_without_template({ count: choice.meetings })
}

export function ProgrammeConfigFields({ templates, storedConfig }: { templates: ConfigKind[]; storedConfig: unknown }) {
  const id = useId()
  const [selection, setSelection] = useState<ProgrammeSelection>(() => initialSelection(storedConfig, templates))

  function update(kindId: number, patch: Partial<ProgrammeSelection[number]>) {
    setSelection(prev => ({ ...prev, [kindId]: { ...(prev[kindId] ?? { on: false, keys: [] }), ...patch } }))
  }

  /**
   * Turned on with nothing ticked: its suggested schedules, or for a type suggesting none (an « Autre évènement ») its
   * unnamed ones by key, so a type turned on is never an empty one.
   */
  function show(kind: ConfigKind, on: boolean) {
    const keys = selection[kind.id]?.keys ?? []
    const suggested = kind.schedules.filter(choice => choice.suggested)
    const first = suggested.length > 0 ? suggested : kind.schedules.filter(choice => choice.scheduleKey != null)
    update(kind.id, { on, ...(on && keys.length === 0 ? { keys: first.map(choice => choice.key) } : {}) })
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
            <div className="border-border flex min-h-11 items-center gap-3 border-b px-3 py-1 text-sm">
              <Checkbox
                id={`${heading}-on`}
                checked={state.on}
                onCheckedChange={checked => show(kind, checked === true)}
              />
              <label id={heading} htmlFor={`${heading}-on`} className="flex min-h-11 flex-1 items-center font-medium">
                {kind.name}
              </label>
            </div>
            {kind.schedules.map(choice => {
              const inputId = `${id}-${kind.id}-${choice.key}`
              return (
                <div key={choice.key} className="flex min-h-11 items-center gap-3 px-3 pl-10 text-sm">
                  <Checkbox
                    id={inputId}
                    checked={state.keys.includes(choice.key)}
                    disabled={!state.on}
                    onCheckedChange={checked => toggle(kind.id, choice.key, checked === true)}
                  />
                  <label
                    htmlFor={inputId}
                    className={cn('flex min-h-11 flex-1 flex-col justify-center py-1', !state.on && 'opacity-60')}
                  >
                    <span>{titleOf(choice, kind)}</span>
                    <span className="text-faint text-xs">{detailOf(choice)}</span>
                  </label>
                </div>
              )
            })}
            {!state.on && <p className="text-faint m-0 px-3 pb-2.5 pl-10 text-xs">{m.board_programme_kind_off()}</p>}
            {state.on && state.keys.length === 0 && (
              <p className="text-warning-text m-0 px-3 pb-2.5 pl-10 text-xs">{m.board_programme_kind_empty()}</p>
            )}
          </fieldset>
        )
      })}

      <p className="text-muted-foreground m-0 text-sm">{m.board_programme_layout()}</p>

      <input type="hidden" name="dynamicConfig" value={JSON.stringify(selectionConfig(selection, templates))} />
    </div>
  )
}
