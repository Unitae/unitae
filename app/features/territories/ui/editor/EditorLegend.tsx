import { MapDot } from '@unitae/ui'
import type { ReactNode } from 'react'
import * as m from '~/i18n/paraglide/messages'

/** What the pins mean, in one line at the bottom of the map. */
export function EditorLegend({ mode, number }: { mode: 'new' | 'edit'; number: string }) {
  const items =
    mode === 'edit'
      ? ([
          ['in', number],
          ['free', m.territory_editor_legend_free()],
          ['other', m.territory_editor_legend_other()],
          ['add', m.territory_editor_legend_added()],
          ['remove', m.territory_editor_legend_removed()],
        ] as const)
      : ([
          ['add', m.territory_editor_legend_chosen()],
          ['free', m.territory_editor_legend_free()],
          ['other', m.territory_editor_legend_other()],
        ] as const)

  return (
    <LegendBox>
      {items.map(([state, label]) => (
        <LegendItem key={state} mark={<MapDot state={state} size="small" />} label={label} />
      ))}
    </LegendBox>
  )
}

export function LegendBox({ children }: { children: ReactNode }) {
  return (
    <ul
      aria-label={m.territory_editor_legend()}
      className="flex max-w-md flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-md bg-surface px-3 py-2 text-muted-foreground text-xs shadow-md ring-1 ring-border"
    >
      {children}
    </ul>
  )
}

export function LegendItem({ mark, label }: { mark: ReactNode; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      {mark}
      {label}
    </li>
  )
}
