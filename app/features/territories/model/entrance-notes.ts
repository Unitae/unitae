import type { HolderEntrance } from '~/features/territories/model/holder-territory'

/** The entrances whose holder has something to know, in the order given. */
export function entrancesWithNotes(entrances: HolderEntrance[]): HolderEntrance[] {
  return entrances.filter(entrance => entrance.notes !== '')
}

/** Changes when a note is added, changed, removed or moved to another entrance. Short, and says nothing of the notes: it is kept in the browser. */
export function notesFingerprint(entrances: HolderEntrance[]): string {
  const text = JSON.stringify(
    entrancesWithNotes(entrances)
      .map(({ id, notes }) => [id, notes])
      .sort(),
  )
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0
  return hash.toString(36)
}

/**
 * Whether the notes open over the map by themselves. On a wide screen: always when the map is alone, never beside the
 * list, which already shows them. On a smaller one: until the holder has closed them, and again once they change.
 */
export function notesOpenByThemselves(page: {
  wide: boolean
  listShown: boolean
  /** The fingerprint kept when the holder last closed them; null when they never did. */
  closed: string | null
  fingerprint: string
}): boolean {
  if (page.wide) return !page.listShown
  return page.closed !== page.fingerprint
}
