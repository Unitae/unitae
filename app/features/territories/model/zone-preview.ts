import type { EditorEntrance } from './editor-entrance.type'

export interface ZonePreviewTerritory {
  id: number
  number: string
  /** Has a zone. Without one, it still goes by its list. */
  drawn: boolean
}

/** What saving a drawn zone would do. */
export interface ZonePreview {
  /** The entrances the territory would hold. */
  entrances: EditorEntrance[]
  /** Those of them it does not hold today, and the territories of its type they come from. */
  entering: { id: number; from: ZonePreviewTerritory[] }[]
  /** Those it would lose, and the territory whose zone takes them, if any. */
  leaving: { entrance: EditorEntrance; to: ZonePreviewTerritory | null }[]
}
