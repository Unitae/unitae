import { SegmentedControl } from '@unitae/ui'
import { type CSSProperties, type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { Form, useRevalidator } from 'react-router'

import type { BaseMap } from '~/features/territories/model/base-map.type'
import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import { pinState } from '~/features/territories/model/territory-draft'
import type { KindKey, TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import { ZONE_UNCHANGED } from '~/features/territories/model/zone-drawing'
import type { Zoning } from '~/features/territories/model/zoning.type'
import * as m from '~/i18n/paraglide/messages'
import { UnsavedChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { cn } from '~/shared/utils/utils'
import { EditorColumnHeader } from '../editor/EditorColumnHeader'
import { EditorEntranceCard } from '../editor/EditorEntranceCard'
import { bboxUrl, EditorSaveBar, PHONE_MAP, RefusalBanner, useTopOnPhone } from '../editor/editor-parts'
import type { EditorActionData } from '../editor/TerritoryEditor'
import { useRoadEdge } from './use-road-edge'
import { useZoneEditor } from './use-zone-editor'
import { ZoneEntranceList } from './ZoneEntranceList'
import { ZoneLegend } from './ZoneLegend'
import { type ZoneDrawingControls, ZoneMap } from './ZoneMap'
import { ZoneMapBar, ZoneSection } from './ZoneSection'

interface ZoneEditorProps {
  mode: 'new' | 'edit'
  territory: { id: number | null; number: string; kind: TerritoryKindRef; notes: string }
  saved: EditorEntrance[]
  zoning: Zoning
  /** The types a new territory can take, and those of them made by zone. */
  kinds: TerritoryKindRef[]
  kindsByZone: KindKey[]
  /** Creating: another type is another editor, by entrance or around other zones. */
  onKind?: (kind: KindKey, number: string) => void
  /** Creating: the number offered for the type. */
  offered?: string
  /** The instance's base map; without one, the list is read and the zone stays as it is. */
  map: BaseMap | null
  center: { lat: number; lng: number } | null
  cancelTo: string
  result: EditorActionData | undefined
  help?: ReactNode
}

/**
 * The editor of a territory made by zone, for creation and edition alike. It is laid out as the one by entrance, but
 * the person only draws: the surveyed buildings inside the zone are the territory.
 */
export function ZoneEditor(props: ZoneEditorProps) {
  const { mode, territory, saved, zoning, kinds, kindsByZone, map, cancelTo, result } = props
  const formId = useId()
  const kind = territory.kind.key
  const editor = useZoneEditor({ mode, territory, saved, zoning, offered: props.offered ?? '' })
  const { zone, selected, stage } = editor
  const { surveyed } = zoning
  const controls = useRef<ZoneDrawingControls | null>(null)
  const road = useRoadEdge(editor, controls, zoning.neighbours)
  const closeZone = () => controls.current?.closeZone()
  const mapShown = map != null && editor.view === 'map'
  const { ref: mapRef, top } = useTopOnPhone(mapShown)
  const buildUrl = useCallback(
    (bbox: { swLat: number; swLng: number; neLat: number; neLng: number }) => bboxUrl(bbox, territory.id, kind),
    [territory.id, kind],
  )

  const refusal = useRefusal(result, editor)

  const buildings =
    editor.buildings == null || !surveyed ? [] : [m.territory_zone_surveyed_count({ count: editor.buildings })]
  const listTitle = zone == null || !editor.known ? m.territory_editor_entrances() : m.territory_zone_inside()
  return (
    <div
      data-full-bleed=""
      // Full screen on a phone: the save bar takes the tab bar's place, as in the editor by entrance.
      data-bottom-sheet=""
      className="flex flex-col max-md:-mx-4 md:-mx-6 md:-mt-6 md:-mb-6 md:h-[calc(100dvh-3rem)] md:flex-row"
    >
      <UnsavedChangesDialog blocker={editor.blocker} />
      {map != null && (
        <>
          <div className="flex flex-col gap-3 border-border border-b px-4 pb-3 md:hidden">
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
                { value: 'list', label: m.territory_editor_heading() },
              ]}
            />
          </div>
          <div
            ref={mapRef}
            style={top == null ? undefined : ({ '--map-top': `${top}px` } as CSSProperties)}
            className={cn('min-w-0 md:h-full md:flex-1', mapShown ? PHONE_MAP : 'max-md:hidden')}
          >
            <ZoneMap
              map={map}
              className="size-full"
              label={
                mode === 'edit'
                  ? m.territory_zone_map_label({ number: territory.number })
                  : m.territory_zone_map_label_new()
              }
              bboxUrl={buildUrl}
              own={editor.own}
              draft={editor.draft}
              center={props.center}
              selectedId={selected?.id ?? null}
              hotId={editor.hotId}
              focus={editor.focus}
              zone={zone}
              neighbours={zoning.neighbours}
              touched={stage === 'drawing' ? [] : editor.touched}
              stage={stage}
              revision={editor.revision}
              corner={editor.corner}
              controls={controls}
              refreshKey={editor.version}
              legend={<ZoneLegend number={mode === 'edit' ? territory.number : null} surveyed={surveyed} />}
              bar={
                <ZoneMapBar
                  editor={editor}
                  road={road}
                  onClose={closeZone}
                  onUndoPoint={() => controls.current?.undoPoint()}
                />
              }
              card={
                selected && (
                  <EditorEntranceCard
                    key={selected.id}
                    entrance={selected}
                    change={editor.draft.get(selected.id) ?? null}
                    pin={pinState(selected.id, selected.standing, editor.draft)}
                    kind={kind}
                    onClose={editor.close}
                  />
                )
              }
              onSelect={editor.setSelected}
              onHover={editor.setHotId}
              onCorner={editor.setCorner}
              side={road.side}
              road={road.search.status === 'found' ? road.search.points : null}
              onSide={road.pick}
              onLaid={editor.setLaid}
              onReshaped={editor.reshaped}
            />
          </div>
        </>
      )}

      <div
        className={cn(
          'flex min-h-0 flex-col bg-surface md:border-border',
          map != null ? 'md:w-100 md:shrink-0 md:border-l' : 'md:mx-auto md:w-full md:max-w-2xl md:border-x',
          mapShown && 'max-md:hidden',
        )}
      >
        <Form
          method="post"
          id={formId}
          // On a phone's map the number is a tab away: the browser can't point at a field that does not show.
          onInvalidCapture={event => {
            const field = event.target
            editor.setView('list')
            if (field instanceof HTMLElement) requestAnimationFrame(() => field.focus())
          }}
          className="min-h-0 flex-1 overflow-y-auto pb-24 md:pb-20"
        >
          <EditorColumnHeader
            mode={mode}
            number={editor.number}
            onNumber={editor.setNumber}
            numberError={result?.numberError ?? null}
            kind={kind}
            kinds={kinds}
            kindsByZone={kindsByZone}
            onKind={next => props.onKind?.(next, editor.number)}
            notes={editor.notes}
            onNotes={editor.setNotes}
            content={surveyed ? editor.content : null}
            extent={buildings}
            help={props.help}
          />
          <RefusalBanner message={refusal} taken={[]} onDrop={() => undefined} />
          <ZoneSection
            editor={editor}
            road={road}
            mode={mode}
            number={territory.number}
            drawable={map != null}
            surveyed={surveyed}
            onClose={closeZone}
          />
          <ZoneEntranceList
            title={listTitle}
            groups={editor.groups}
            kind={kind}
            selectedId={selected?.id ?? null}
            hotId={editor.hotId}
            empty={zone == null || !editor.known || !surveyed ? null : m.territory_zone_inside_empty()}
            onPick={editor.pick}
            onHover={editor.setHotId}
          />
          <input type="hidden" name="zone" value={editor.changed ? JSON.stringify(zone) : ZONE_UNCHANGED} />
        </Form>
      </div>

      <EditorSaveBar
        beside={map != null}
        mode={mode}
        formId={formId}
        changes={editor.changes}
        summary={zone == null ? m.territory_zone_not_drawn() : [m.territory_zone_drawn(), ...buildings].join(' · ')}
        blocked={stage === 'drawing' || (mode === 'new' && zone == null)}
        cancelTo={cancelTo}
      />
    </div>
  )
}

/** What the last save was refused for, until the zone changes. */
function useRefusal(result: EditorActionData | undefined, editor: ReturnType<typeof useZoneEditor>) {
  const { zone, refresh, setView } = editor
  const [refusal, setRefusal] = useState(result?.formError)
  const { revalidate } = useRevalidator()
  // biome-ignore lint/correctness/useExhaustiveDependencies: a refusal is about the zone it refused, not the next one
  useEffect(() => setRefusal(undefined), [zone])
  // The zone in the way may have been drawn since the page was opened: the neighbours are read again to show it. That
  // clears the action's answer, so what it said is kept here.
  useEffect(() => {
    if (result == null) return
    setRefusal(result.formError)
    if (result.overlap) {
      revalidate()
      refresh()
    }
    // On a phone the map shows an overlap by itself; any other refusal is written in the column, a tab away.
    else setView('list')
  }, [result, revalidate, refresh, setView])
  return refusal
}
