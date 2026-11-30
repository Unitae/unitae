/** One programme as the programmes list shows it: what it is, what is left to fill, and what the reader may do. */
export interface ProgrammeRowData {
  id: number
  name: string
  startDate: Date | string
  endDate: Date | string
  /** Whole days (D14): no hours, shown as a range at the top of its week (D66). */
  allDay: boolean
  status: string
  kind: { name: string; color: string } | null
  parts: { total: number; filled: number }
  services: { total: number; filled: number }
  /** A meeting with no programme yet: « Pas encore de programme » rather than a draft, and never published. */
  awaitingProgramme: boolean
  /** Assignments falling in an absence that the reader may reassign; 0 once the programme is under way. */
  review: number
  /** Change it (date, hours, kind) and open its editor. */
  canEdit: boolean
  /** Delete it: « Gérer », or its kind's own responsible (D54). */
  canDelete: boolean
  /** « Tout publier »: a schedule of the reader's is a draft, or the bare event is and they may publish it (D43, D52). */
  canRelease: boolean
  /** « Tout retirer »: a schedule of the reader's is published, or the bare event is. */
  canUnrelease: boolean
}
