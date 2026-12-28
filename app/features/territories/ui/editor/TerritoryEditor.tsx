import { SegmentedControl } from '@unitae/ui'
import { type CSSProperties, type ReactNode, useCallback, useId } from 'react'
import { Form } from 'react-router'

import type { BaseMap } from '~/features/territories/model/base-map.type'
import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import * as m from '~/i18n/paraglide/messages'
import { UnsavedChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { cn } from '~/shared/utils/utils'
import { EditorColumnHeader } from './EditorColumnHeader'
import { EditorChanges, EditorEntranceList } from './EditorEntranceList'
import { EditorLegend } from './EditorLegend'
import { EditorMap } from './EditorMap'
import { EditorSearch } from './EditorSearch'
import { entrancesCount, streetsCount } from './editor-labels'
import {
  bboxUrl,
  contentLabel,
  EditorSaveBar,
  emptyText,
  PHONE_MAP,
  RefusalBanner,
  SelectedCard,
  SubmissionInputs,
  useTopOnPhone,
} from './editor-parts'
import { useTerritoryEditor } from './use-territory-editor'

/** What the editor's action answers when it refuses a save; the changes stay on the page. */
export interface EditorActionData {
  numberError?: string
  formError?: string
  taken?: { id: number; address: string; territoryNumber: string }[]
  /** The zone overlaps another, perhaps drawn since the page was opened: the neighbours are to be read again. */
  overlap?: boolean
}

interface TerritoryEditorProps {
  mode: 'new' | 'edit'
  territory: { id: number | null; number: string; type: TerritoryKindKey; notes: string }
  saved: EditorEntrance[]
  /** The types a new territory can take. */
  kinds: TerritoryKindKey[]
  /** Those of them made by zone: choosing one leaves this editor for the zone's, with the number if one was typed. */
  kindsByZone?: TerritoryKindKey[]
  onKindByZone?: (kind: TerritoryKindKey, number: string) => void
  /** The instance's base map; without one, entrances are found by their address instead. */
  map: BaseMap | null
  center: { lat: number; lng: number } | null
  cancelTo: string
  result: EditorActionData | undefined
  /** Creating: the next free number of each type. */
  suggestions?: Partial<Record<TerritoryKindKey, string>>
  /** The page's « ? »: the top bar shows it from md, the column's title row on a phone. */
  help?: ReactNode
}

/**
 * The territory editor, for creation and edition alike: the map on the left, the territory's column on the right,
 * the save bar at the bottom of the column. On a phone, « Carte » and « Entrées » take the screen in turn.
 */
export function TerritoryEditor(props: TerritoryEditorProps) {
  const { mode, territory, saved, kinds, map, center, cancelTo, result, suggestions } = props
  const formId = useId()
  const editor = useTerritoryEditor({ mode, territory, saved, refused: result?.taken ?? [], suggestions })
  const { draft, kind, selected } = editor
  const mapShown = map != null && editor.view === 'map'
  const { ref: mapRef, top } = useTopOnPhone(mapShown)
  // Stable: the zone loader is rebuilt, and its cache dropped, whenever it changes.
  const zoneUrl = useCallback(
    (bbox: { swLat: number; swLng: number; neLat: number; neLng: number }) => bboxUrl(bbox, territory.id, kind),
    [territory.id, kind],
  )

  return (
    <div
      data-full-bleed=""
      // Full screen on a phone: the save bar takes the tab bar's place, as the board draws it.
      data-bottom-sheet=""
      className="flex flex-col max-md:-mx-4 md:-mx-6 md:-mt-6 md:-mb-6 md:h-[calc(100dvh-3rem)] md:flex-row"
    >
      <UnsavedChangesDialog blocker={editor.blocker} />
      {map != null && (
        <>
          <div className="flex flex-col gap-3 border-border border-b px-4 pb-3 md:hidden">
            {/* The page's title on a phone, where the column with its header is a tab away. */}
            <p className="m-0 text-h1">
              {mode === 'new'
                ? m.territory_editor_new_heading()
                : m.territory_editor_edit_heading({ number: territory.number })}
            </p>
            <SegmentedControl
              aria-label={m.territory_editor_views()}
              value={editor.view}
              onValueChange={editor.setView}
              className="w-full"
              options={[
                { value: 'map', label: m.territory_editor_view_map() },
                { value: 'list', label: `${m.territory_editor_view_list()} ${editor.kept.length}` },
              ]}
            />
          </div>
          <div
            ref={mapRef}
            style={top == null ? undefined : ({ '--map-top': `${top}px` } as CSSProperties)}
            className={cn('min-w-0 md:h-full md:flex-1', mapShown ? PHONE_MAP : 'max-md:hidden')}
          >
            <EditorMap
              map={map}
              className="size-full"
              label={territoryMapLabel(mode, territory.number)}
              bboxUrl={zoneUrl}
              refreshKey={editor.zoneVersion}
              own={editor.own}
              draft={draft}
              center={center}
              selectedId={selected?.id ?? null}
              hotId={editor.hotId}
              focus={editor.focus}
              hint={mode === 'new' && draft.size === 0 ? m.territory_editor_map_hint_new() : null}
              legend={<EditorLegend mode={mode} number={territory.number} />}
              card={
                selected && (
                  <SelectedCard
                    key={selected.id}
                    entrance={selected}
                    draft={draft}
                    kind={kind}
                    change={editor.change}
                    undo={editor.undo}
                    close={editor.close}
                  />
                )
              }
              onSelect={editor.setSelected}
              onHover={editor.setHotId}
            />
          </div>
        </>
      )}

      <div
        className={cn(
          'flex min-h-0 flex-col bg-surface md:border-border',
          // Beside the map, a column; without one, the page's readable measure.
          map != null ? 'md:w-100 md:shrink-0 md:border-l' : 'md:mx-auto md:w-full md:max-w-2xl md:border-x',
          mapShown && 'max-md:hidden',
        )}
      >
        <Form method="post" id={formId} className="min-h-0 flex-1 overflow-y-auto pb-24 md:pb-20">
          <EditorColumnHeader
            mode={mode}
            number={editor.number}
            onNumber={editor.setNumber}
            numberError={result?.numberError ?? null}
            kind={kind}
            kinds={kinds}
            kindsByZone={props.kindsByZone}
            onKind={next => {
              if (props.kindsByZone?.includes(next)) props.onKindByZone?.(next, editor.numberFor(next))
              else editor.changeKind(next)
            }}
            notes={editor.notes}
            onNotes={editor.setNotes}
            content={editor.content}
            extent={[entrancesCount(editor.kept.length), ...(editor.streets > 0 ? [streetsCount(editor.streets)] : [])]}
            help={props.help}
          />
          <RefusalBanner message={result?.formError} taken={editor.taken} onDrop={editor.undo} />
          {map == null && (
            <EditorSearch
              kind={kind}
              territoryId={territory.id}
              draft={draft}
              onAdd={entrance => editor.change({ kind: 'add', entrance })}
              onTake={(entrance, from) => editor.change({ kind: 'take', entrance, from })}
            />
          )}
          <EditorEntranceList
            groups={editor.groups}
            creating={mode === 'new'}
            kind={kind}
            count={editor.kept.length}
            selectedId={selected?.id ?? null}
            hotId={editor.hotId}
            empty={emptyText(mode, saved.length > 0, map != null, territory.number)}
            onPick={editor.pick}
            onHover={editor.setHotId}
            onRemove={entrance => editor.change({ kind: 'remove', entrance })}
            onUndo={editor.undo}
          />
          <EditorChanges draft={draft} kind={kind} onUndoAll={editor.reset} />
          <SubmissionInputs submission={editor.submission} />
        </Form>
      </div>

      <EditorSaveBar
        beside={map != null}
        mode={mode}
        formId={formId}
        changes={editor.changes}
        summary={contentLabel(kind, editor.kept)}
        cancelTo={cancelTo}
      />
    </div>
  )
}

function territoryMapLabel(mode: 'new' | 'edit', number: string): string {
  return mode === 'edit' ? m.territory_editor_map_label({ number }) : m.territory_editor_map_label_new()
}
