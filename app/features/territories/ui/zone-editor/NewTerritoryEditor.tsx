import { type ReactNode, useState } from 'react'

import type { BaseMap } from '~/features/territories/model/base-map.type'
import { type KindKey, TerritoryKindKey, type TerritoryKindRef } from '~/features/territories/model/territory-kind.type'
import type { Zoning } from '~/features/territories/model/zoning.type'
import { type EditorActionData, TerritoryEditor } from '../editor/TerritoryEditor'
import { offeredNumber } from '../editor/use-territory-editor'
import { ZoneEditor } from './ZoneEditor'

interface NewTerritoryEditorProps {
  kinds: TerritoryKindRef[]
  /** The next free number of each type. */
  suggestions: Partial<Record<KindKey, string>>
  /** The types made by zone, each with the zones drawn. */
  zoning: Partial<Record<KindKey, Zoning>>
  map: BaseMap | null
  center: { lat: number; lng: number } | null
  result: EditorActionData | undefined
  help?: ReactNode
}

/**
 * Creating a territory: the type chosen decides which editor makes it, by entrance or by zone. A number typed
 * goes from one to the other; what was chosen or drawn does not, since it belongs to the type left.
 */
export function NewTerritoryEditor({ suggestions, zoning, result, ...page }: NewTerritoryEditorProps) {
  const [chosen, setChosen] = useState<{ kind: KindKey; number: string }>({
    kind: TerritoryKindKey.Classical,
    number: suggestions[TerritoryKindKey.Classical] ?? '',
  })
  // A refusal speaks of the territory it refused: it does not follow to another type.
  const [refusalOf, setRefusalOf] = useState<EditorActionData | undefined>(undefined)
  const type = page.kinds.find(kind => kind.key === chosen.kind) ?? page.kinds[0]
  const shared = {
    ...page,
    mode: 'new' as const,
    territory: { id: null, number: chosen.number, kind: type, notes: '' },
    saved: [],
    kindsByZone: page.kinds.map(kind => kind.key).filter(key => zoning[key] != null),
    cancelTo: '/territories',
    result: result === refusalOf ? undefined : result,
  }
  const choose = (kind: KindKey, number: string) => {
    setChosen({ kind, number })
    setRefusalOf(result)
  }

  const zones = zoning[chosen.kind]
  if (zones != null) {
    return (
      <ZoneEditor
        key={chosen.kind}
        {...shared}
        zoning={zones}
        offered={suggestions[chosen.kind] ?? ''}
        onKind={(next, number) => choose(next, offeredNumber(number, chosen.kind, next, suggestions))}
      />
    )
  }
  return <TerritoryEditor key="by-entrance" {...shared} suggestions={suggestions} onKindByZone={choose} />
}
