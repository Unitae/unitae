import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigation } from 'react-router'

import type { EditorEntrance } from '~/features/territories/model/editor-entrance.type'
import { byStreet, contentOf, type DraftRow, EMPTY_DRAFT } from '~/features/territories/model/territory-draft'
import type { TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import { type ZonePoint, zoneProblem } from '~/features/territories/model/territory-zone'
import { previewDraft, withoutCorner, zoneAround, zonesTouched } from '~/features/territories/model/zone-drawing'
import type { Zoning } from '~/features/territories/model/zoning.type'
import { getLocale } from '~/i18n/paraglide/runtime'
import { useUnsavedChanges } from '~/shared/ui/hooks/use-unsaved-changes'
import type { EditorMapFocus } from '../editor/EditorMap'
import { type MapEntrance, ownMapEntrance } from '../editor/editor-map-entrance'
import { useZonePreview } from './use-zone-preview'

/** At rest; laying the points of a new zone; moving those of the zone there is. */
export type ZoneStage = 'rest' | 'drawing' | 'shaping'

export interface ZoneEditorInput {
  mode: 'new' | 'edit'
  territory: { id: number | null; number: string; kind: TerritoryKindRef; notes: string }
  saved: EditorEntrance[]
  zoning: Zoning
  /** Creating: the number offered, which is not a change of the person's. */
  offered: string
}

/** The zone editor's state: the fields, the zone as drawn so far, and what it would change. */
export function useZoneEditor({ mode, territory, saved, zoning, offered }: ZoneEditorInput) {
  const [number, setNumber] = useState(territory.number)
  const [notes, setNotes] = useState(territory.notes)
  /** The zone drawn here; null while it is the saved one. */
  const [drawn, setDrawn] = useState<ZonePoint[] | null>(null)
  const [stage, setStage] = useState<ZoneStage>('rest')
  const [laid, setLaidCount] = useState(0)
  /** Whether the last thing laid is a road, which can be made straight again. */
  const [endsOnRoad, setEndsOnRoad] = useState(false)
  const [corner, setCorner] = useState<number | null>(null)
  // Bumped when the drawing must start afresh: the zone changed otherwise than by its handles, or is drawn again.
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState<MapEntrance | null>(null)
  const [hotId, setHotId] = useState<number | null>(null)
  const [focus, setFocus] = useState<EditorMapFocus | null>(null)
  const [view, setView] = useState<'map' | 'list'>('map')

  const zone = drawn ?? zoning.zone
  // Bumped to read again what others may have changed: the entrances on the map, and what the zone would change.
  const [version, setVersion] = useState(0)
  const { status, answer } = useZonePreview(drawn, territory.id, territory.kind.key, version)
  const draft = useMemo(() => (answer == null ? EMPTY_DRAFT : previewDraft(answer.preview)), [answer])
  /** Whether the entrances listed are those of the zone shown: not before the server has said what a new one holds. */
  const known = drawn == null || answer != null
  const inside = answer?.preview.entrances ?? saved
  const groups = useMemo(() => {
    const rows = inside.map((entrance): DraftRow => ({ entrance, change: draft.get(entrance.id) ?? null }))
    return byStreet(rows, getLocale())
  }, [inside, draft])
  const own = useMemo(() => saved.filter(entrance => entrance.latitude != null).map(ownMapEntrance), [saved])
  const proposal = useMemo(
    () => zoneAround(own.map(entrance => ({ lat: entrance.latitude ?? 0, lng: entrance.longitude ?? 0 }))),
    [own],
  )
  const problem = useMemo(() => (zone == null ? null : zoneProblem(zone)), [zone])
  const touched = useMemo(
    () => (zone == null || problem != null ? [] : zonesTouched(zone, zoning.neighbours)),
    [zone, problem, zoning.neighbours],
  )

  const fieldsChanged =
    mode === 'edit' ? Number(number.trim() !== territory.number) + Number(notes !== territory.notes) : 0
  const dirty = drawn != null || stage === 'drawing' || fieldsChanged > 0 || (mode === 'new' && number !== offered)
  const { blocker, setDirty } = useUnsavedChanges()
  const idle = useNavigation().state === 'idle'
  useEffect(() => {
    if (idle) setDirty(dirty)
  }, [dirty, idle, setDirty])

  const enter = useCallback((next: ZoneStage) => {
    setStage(next)
    setSelected(null)
    setCorner(null)
    setLaidCount(0)
    setEndsOnRoad(false)
    if (next !== 'rest') setView('map')
  }, [])
  const setLaid = useCallback((count: number, onRoad: boolean) => {
    setLaidCount(count)
    setEndsOnRoad(onRoad)
  }, [])
  /** The map closed the zone, or moved, added or removed one of its points. */
  const reshaped = useCallback((points: ZonePoint[]) => {
    setDrawn(points)
    // A point added or removed shifts the others: the one picked would become its neighbour.
    setCorner(null)
    setStage('shaping')
  }, [])
  const replace = (points: ZonePoint[] | null, next: ZoneStage) => {
    setDrawn(points)
    setRevision(value => value + 1)
    enter(next)
  }

  const refresh = useCallback(() => setVersion(value => value + 1), [])
  const close = useCallback(() => setSelected(null), [])
  useZoneKeys({ card: selected != null, stage, close, finish: enter })

  /** A row of the list: its card opens and the map goes to it (on a phone, the map comes back). */
  const pick = (entrance: EditorEntrance) => {
    const standing = own.find(candidate => candidate.id === entrance.id)
    setSelected(standing ?? { ...ownMapEntrance(entrance), standing: 'available' })
    setFocus(previous => ({ id: entrance.id, nonce: (previous?.nonce ?? 0) + 1 }))
    setView('map')
  }

  return {
    number,
    setNumber,
    notes,
    setNotes,
    blocker,
    stage,
    laid,
    setLaid,
    endsOnRoad,
    corner,
    setCorner,
    revision,
    zone,
    changed: drawn != null,
    status,
    answer,
    known,
    version,
    refresh,
    problem,
    touched,
    draft,
    groups,
    own,
    canPropose: proposal != null,
    propose: () => replace(proposal, 'shaping'),
    draw: () => {
      setRevision(value => value + 1)
      enter('drawing')
    },
    shape: () => enter('shaping'),
    rest: () => enter('rest'),
    undoAll: () => replace(null, 'rest'),
    removeCorner: () => {
      if (zone == null || corner == null) return
      replace(withoutCorner(zone, corner), 'shaping')
    },
    reshaped,
    /** Puts another zone under the handles, or the saved one (null). */
    reshapeTo: (points: ZonePoint[] | null) => replace(points, 'shaping'),
    selected,
    setSelected,
    close,
    hotId,
    setHotId,
    focus,
    view,
    setView,
    pick,
    content: {
      before: contentOf(territory.kind.key, saved),
      after: contentOf(territory.kind.key, inside),
    },
    /** How many surveyed buildings the zone holds; null while that is not known. */
    buildings: known ? new Set(inside.flatMap(entrance => entrance.surveyedBuildingIds ?? [])).size : null,
    changes: Number(drawn != null) + fieldsChanged,
  }
}

/** Escape closes the card as it would a popover, and gives the drawing up, or ends the reshaping. */
function useZoneKeys(keys: { card: boolean; stage: ZoneStage; close: () => void; finish: (next: ZoneStage) => void }) {
  const { card, stage, close, finish } = keys
  useEffect(() => {
    if (!card && stage === 'rest') return
    const onKey = (event: KeyboardEvent) => {
      // A dialog or a menu that Escape just closed has taken the key: the drawing is not what it was meant for.
      if (event.key !== 'Escape' || event.defaultPrevented || isTyping(event.target)) return
      if (card) close()
      else finish('rest')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [card, stage, close, finish])
}

/** Whether a key belongs to the field it is pressed in rather than to the map. */
export function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('input, textarea, select, [role=listbox]') != null
}
