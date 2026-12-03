/** What « Supprimer… » says of a kind (D67, D79). */
export interface KindDeletion {
  /** Its events with counts: any keeps it. */
  counted: number
  coming: number
  /** Among those to come, the ones someone prepared or changed. */
  prepared: number
  past: number
  repetitions: number
  /** The schedule templates only it uses, which go with it. */
  scheduleTemplates: number
  /** How many people are told. */
  told: number
}
