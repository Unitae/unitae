import type { ListView } from './list-window'
import type { ProgrammeRowData } from './programme-list.type'

const IN_VIEW: Record<ListView, (row: ProgrammeRowData) => boolean> = {
  upcoming: row => !row.over,
  prepare: row => row.toPrepare,
  past: row => row.over,
}

const MARKS = /\p{M}/gu

/** Folds case and accents, so « evenement » finds « Évènement ». */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(MARKS, '').toLowerCase()
}

/**
 * The loaded rows the events list shows: those of the view, of the types chosen among those it offers (a value it does
 * not offer filters nothing, as the filters' own rule; an event without a type stays, no type filter naming it), and
 * whose name or type's name holds the search.
 */
/** The `type` values of the address that « Types » offers: the others filter nothing. */
export function offeredTypes(types: readonly string[], kinds: readonly string[]): string[] {
  return types.filter(type => kinds.includes(type))
}

export function rowsShown(
  rows: readonly ProgrammeRowData[],
  {
    view,
    types,
    query,
    kinds,
  }: {
    view: ListView
    /** The `type` values of the address. */
    types: readonly string[]
    query: string
    /** The types « Types » offers, as `type` values. */
    kinds: readonly string[]
  },
): ProgrammeRowData[] {
  const chosen = offeredTypes(types, kinds)
  const wanted = foldText(query.trim())
  return rows.filter(
    row =>
      IN_VIEW[view](row) &&
      (chosen.length === 0 || row.kind == null || chosen.includes(String(row.kind.id))) &&
      (wanted === '' ||
        foldText(row.name).includes(wanted) ||
        (row.kind != null && foldText(row.kind.name).includes(wanted))),
  )
}
