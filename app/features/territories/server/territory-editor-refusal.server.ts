import type { ZoneProblem } from '~/features/territories/model/territory-zone'
import { listInWords, zoneProblemLabel } from '~/features/territories/model/zone-problem-label'
import * as m from '~/i18n/paraglide/messages'
import { ConflictError, LockTimeoutError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'

import { EntranceTakenError, type TakenEntrance } from './territory-entrances.server'
import { ZoneOverlapError } from './territory-zone.server'

const MODE_CHANGED = ['territory_kind_by_zone', 'territory_kind_not_by_zone']

export type EditorRefusal =
  | { kind: 'number-taken'; message: string }
  | { kind: 'entrance-taken'; message: string; entrances: TakenEntrance[] }
  | { kind: 'zone'; message: string; overlap: boolean }
  | { kind: 'busy'; message: string }
  | { kind: 'kind-gone'; message: string }

/**
 * What the territory editor says when a save is refused: the number belongs to another territory, entrances were put on
 * another territory of the type in the meantime, the zone can't be saved, the type is no longer made the way the page
 * shows or was removed, or another save, such as an import, holds the territories. Anything else is not a refusal (null): the caller rethrows it.
 * Catch the error outside the transaction, so that nothing written before the refusal stays.
 */
export function editorRefusal(error: unknown, number: string): EditorRefusal | null {
  if (error instanceof EntranceTakenError) {
    const [first] = error.entrances
    const message =
      error.entrances.length === 1 && first != null
        ? m.territory_editor_entrance_taken({ address: first.address, territory: first.territoryNumber })
        : m.territory_editor_entrance_taken_plural({
            count: error.entrances.length,
            list: error.entrances.map(entrance => `${entrance.address} (${entrance.territoryNumber})`).join(', '),
          })
    return { kind: 'entrance-taken', message, entrances: error.entrances }
  }
  if (error instanceof ConflictError && error.message === 'territory_number_taken') {
    return { kind: 'number-taken', message: m.territory_editor_number_taken({ number }) }
  }
  if (error instanceof LockTimeoutError) return { kind: 'busy', message: m.territory_save_busy() }
  if (error instanceof NotFoundError && error.entity === 'TerritoryKind') {
    return { kind: 'kind-gone', message: m.settings_territory_types_gone() }
  }
  const zone = zoneRefusal(error)
  return zone == null
    ? null
    : { kind: 'zone', message: m.territory_zone_refused({ reason: zone }), overlap: error instanceof ZoneOverlapError }
}

function zoneRefusal(error: unknown): string | null {
  if (error instanceof ZoneOverlapError) {
    return m.territory_zone_overlaps({ list: listInWords(error.territories.map(territory => territory.number)) })
  }
  if (error instanceof ConflictError && MODE_CHANGED.includes(error.message)) return m.territory_zone_mode_changed()
  if (error instanceof ValidationError && error.field === 'zone') {
    return error.message === 'zone-missing'
      ? m.territory_zone_missing()
      : zoneProblemLabel(error.message as ZoneProblem)
  }
  return null
}
