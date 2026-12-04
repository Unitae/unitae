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

/** The `type` values of the address that « Types » offers: the others filter nothing. */
export function offeredTypes(types: readonly string[], kinds: readonly string[]): string[] {
  return types.filter(type => kinds.includes(type))
}

/**
 * The rows of the types chosen among those « Types » offers: a value it does not offer filters nothing, as the filters'
 * own rule, and an event without a type stays, no type filter naming it. The calendar reads only this.
 */
export function rowsOfTypes<T extends Pick<ProgrammeRowData, 'kind'>>(
  rows: readonly T[],
  types: readonly string[],
  kinds: readonly string[],
): T[] {
  const chosen = offeredTypes(types, kinds)
  return rows.filter(row => chosen.length === 0 || row.kind == null || chosen.includes(String(row.kind.id)))
}

/**
 * The loaded rows the events list shows: those of the view and of the types chosen, whose name or type's name holds the
 * search.
 */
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
  const wanted = foldText(query.trim())
  return rowsOfTypes(rows, types, kinds).filter(
    row =>
      IN_VIEW[view](row) &&
      (wanted === '' ||
        foldText(row.name).includes(wanted) ||
        (row.kind != null && foldText(row.kind.name).includes(wanted))),
  )
}
