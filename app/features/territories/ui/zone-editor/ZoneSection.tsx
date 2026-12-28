import { Status, StatusIcon, type StatusTone } from '@unitae/ui'
import { Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ZonePreviewTerritory } from '~/features/territories/model/zone-preview'
import { listInWords, zoneProblemLabel } from '~/features/territories/model/zone-problem-label'
import { holderName } from '~/features/territories/ui/attribution-labels'
import { useForeignTerritoryContent } from '~/features/territories/ui/use-foreign-territory-content'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { formatDay } from '~/shared/utils/format-day'
import type { useZoneEditor } from './use-zone-editor'
import { zoneChanges } from './zone-changes'

type Editor = ReturnType<typeof useZoneEditor>

/** Addresses named before the rest is only counted. */
const NAMED = 5

interface ZoneSectionProps {
  editor: Editor
  mode: 'new' | 'edit'
  number: string
  /** Without a base map nothing can be drawn. */
  drawable: boolean
  onClose: () => void
}

/** The territory's zone in the column: where it stands, what it would change, and the buttons to draw it. */
export function ZoneSection({ editor, mode, number, drawable, onClose }: ZoneSectionProps) {
  const { stage, zone } = editor
  return (
    <section aria-labelledby="editor-zone" className="flex flex-col gap-2.5 border-border border-b px-5 py-4">
      <div className="flex items-center gap-2">
        <h2 id="editor-zone" className="font-semibold text-base">
          {m.territory_zone_heading()}
        </h2>
        <span aria-live="polite" className="flex-1 text-faint text-sm tabular-nums">
          {stage === 'drawing'
            ? m.territory_zone_points_count({ count: editor.laid })
            : zone == null && m.territory_zone_to_draw()}
        </span>
        {editor.changed && stage !== 'drawing' && (
          <Button type="button" variant="ghost" size="sm" onClick={editor.undoAll}>
            <Undo2 aria-hidden="true" />
            {m.territory_editor_undo_all()}
          </Button>
        )}
      </div>
      {drawable ? (
        <>
          {zone == null && stage === 'rest' && (
            <p className="text-muted-foreground text-sm leading-relaxed">
              {mode === 'new' ? m.territory_zone_intro_new() : m.territory_zone_intro_list({ number })}
            </p>
          )}
          {zone != null && stage !== 'drawing' && <ZoneState editor={editor} />}
          <div className="flex flex-wrap gap-2 max-md:hidden">
            <ZoneButtons editor={editor} onClose={onClose} />
          </div>
        </>
      ) : (
        <p className="text-muted-foreground text-sm leading-relaxed">
          {mode === 'new' ? m.territory_zone_no_map_new() : m.territory_zone_no_map_edit()}
        </p>
      )}
    </section>
  )
}

/** What fits the stage. On a phone, the same over the map. */
function ZoneButtons({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  if (editor.stage === 'drawing') {
    return (
      <>
        <Button type="button" size="sm" disabled={editor.laid < 3} onClick={onClose}>
          {m.territory_zone_close()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={editor.rest}>
          {m.territory_zone_abandon()}
        </Button>
      </>
    )
  }
  if (editor.stage === 'shaping') {
    return (
      <>
        <Button type="button" size="sm" onClick={editor.rest}>
          {m.territory_zone_finish()}
        </Button>
        {editor.corner != null && <RemoveCorner editor={editor} />}
        <Button type="button" variant="ghost" size="sm" onClick={editor.draw}>
          {m.territory_zone_redraw()}
        </Button>
      </>
    )
  }
  if (editor.zone != null) {
    return (
      <>
        <Button type="button" variant="outline" size="sm" onClick={editor.shape}>
          {m.territory_zone_reshape()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={editor.draw}>
          {m.territory_zone_redraw()}
        </Button>
      </>
    )
  }
  return (
    <>
      {editor.canPropose && (
        <Button type="button" size="sm" onClick={editor.propose}>
          {m.territory_zone_from_entrances()}
        </Button>
      )}
      <Button type="button" variant={editor.canPropose ? 'outline' : 'default'} size="sm" onClick={editor.draw}>
        {m.territory_zone_draw()}
      </Button>
    </>
  )
}

function RemoveCorner({ editor }: { editor: Editor }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={editor.corner == null || (editor.zone?.length ?? 0) <= 3}
      onClick={editor.removeCorner}
    >
      {m.territory_zone_remove_point()}
    </Button>
  )
}

/** The phone's bar at the bottom of the map: what to do, and the buttons under the thumb. */
export function ZoneMapBar({
  editor,
  onUndoPoint,
  onClose,
}: {
  editor: Editor
  onUndoPoint: () => void
  onClose: () => void
}) {
  const { stage, laid } = editor
  const hint =
    stage === 'drawing'
      ? m.territory_zone_hint_draw_touch()
      : stage === 'shaping'
        ? m.territory_zone_hint_shape_touch()
        : null
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface p-2.5 text-sm shadow-lg ring-1 ring-border [&_button]:h-11 [&_button]:flex-1">
      {hint != null && (
        <p role="status" className="flex flex-wrap gap-x-2 px-0.5 text-muted-foreground">
          {hint}
          {stage === 'drawing' && (
            <span className="text-faint tabular-nums">{m.territory_zone_points_count({ count: laid })}</span>
          )}
        </p>
      )}
      <ZoneBarState editor={editor} />
      <div className="flex flex-wrap gap-2">
        {stage === 'drawing' ? (
          <>
            <Button type="button" variant="ghost" onClick={editor.rest}>
              {m.territory_zone_abandon()}
            </Button>
            <Button type="button" variant="outline" disabled={laid === 0} onClick={onUndoPoint}>
              {m.territory_zone_undo_point()}
            </Button>
            <Button type="button" disabled={laid < 3} onClick={onClose}>
              {m.territory_zone_close()}
            </Button>
          </>
        ) : stage === 'shaping' ? (
          <>
            <RemoveCorner editor={editor} />
            <Button type="button" onClick={editor.rest}>
              {m.territory_zone_finish()}
            </Button>
          </>
        ) : (
          <ZoneButtons editor={editor} onClose={onClose} />
        )}
      </div>
    </div>
  )
}

/** On the phone's map, only what stops the save: the rest is in the column. */
function ZoneBarState({ editor }: { editor: Editor }) {
  const stopped = editor.stage === 'drawing' ? null : stoppedBy(editor)
  return stopped == null ? null : <Status tone="danger">{stopped}</Status>
}

function stoppedBy({ problem, touched }: Editor): string | null {
  if (problem != null) return zoneProblemLabel(problem)
  if (touched.length === 0) return null
  return m.territory_zone_overlaps({ list: listInWords(touched.map(neighbour => neighbour.number)) })
}

function ZoneState({ editor }: { editor: Editor }) {
  const { preview, status, zone } = editor
  const stopped = stoppedBy(editor)
  const changes = preview == null || zone == null ? null : zoneChanges(preview, zone)
  return (
    <ul aria-live="polite" className="flex flex-col gap-1.5 text-sm">
      {stopped != null ? (
        <Line tone="danger">{stopped}</Line>
      ) : (
        <Line tone="success">{m.territory_zone_no_overlap()}</Line>
      )}
      {status === 'failed' && <Line tone="warning">{m.territory_zone_preview_failed()}</Line>}
      {changes != null && (
        <>
          {changes.entering.length > 0 && (
            <Line tone="neutral">
              {m.territory_zone_entering({ count: changes.entering.length, list: shortList(changes.entering) })}
            </Line>
          )}
          {changes.taken.map(({ from, addresses }) => (
            <Line key={from.id} tone="neutral">
              {m.territory_zone_taken({ count: addresses.length, from: from.number, list: shortList(addresses) })}
              {!from.drawn && ` ${m.territory_zone_from_undrawn({ territory: from.number })}`}
              <Holder territory={from} />
            </Line>
          ))}
          {changes.passing.map(({ to, addresses }) => (
            <Line key={to.id} tone="neutral">
              {m.territory_zone_passes({ count: addresses.length, territory: to.number, list: shortList(addresses) })}
            </Line>
          ))}
          {changes.leaving.length > 0 && (
            <Line tone="warning">
              {m.territory_zone_leaving({ count: changes.leaving.length, list: shortList(changes.leaving) })}
            </Line>
          )}
          {changes.unfit.length > 0 && (
            <Line tone="warning">
              {m.territory_zone_unfit({ count: changes.unfit.length, list: shortList(changes.unfit) })}
            </Line>
          )}
        </>
      )}
    </ul>
  )
}

function Line({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <li className="flex gap-2 text-muted-foreground leading-relaxed">
      <StatusIcon tone={tone} className="mt-1 shrink-0" />
      <span className="min-w-0">{children}</span>
    </li>
  )
}

/** Who has the territory an entrance is taken from: their card changes at once. */
function Holder({ territory }: { territory: ZonePreviewTerritory }) {
  const foreign = useForeignTerritoryContent(territory.id)
  const holder = foreign.status === 'ready' ? foreign.content.holder : null
  if (holder == null) return null
  const name = holderName(holder)
  if (holder.until == null) return ` ${m.territory_zone_holder({ territory: territory.number, name })}`
  const date = formatDay(holder.until, { day: 'numeric', month: 'long' })
  return ` ${m.territory_zone_holder_until({ territory: territory.number, name, date })}`
}

function shortList(addresses: string[]): string {
  // A remainder of one takes as much room as the address itself.
  if (addresses.length <= NAMED + 1) return listInWords(addresses)
  return m.territory_zone_more({ list: addresses.slice(0, NAMED).join(', '), count: addresses.length - NAMED })
}
