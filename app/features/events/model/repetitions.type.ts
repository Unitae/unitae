/** The repetition that takes over from a row's on a date (spec §5.6): shown on that row (« 10:00 à partir du 2 déc. »). */
export interface RepetitionChange {
  id: number
  /** Local day `YYYY-MM-DD` it starts on. */
  validFrom: string
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
}

/** One repetition on the « Répétitions » page (spec D56). */
export interface RepetitionRow {
  id: number
  /** 0 = Sunday, as on the kinds. */
  weekDay: number
  startTime: string
  endTime: string
  /** Its events' name, when it names them; the kind's otherwise (D34). */
  name: string | null
  /** Local days `YYYY-MM-DD`, inclusive; no end while open-ended. */
  validFrom: string
  validUntil: string | null
  /** No longer in force today. */
  ended: boolean
  next: RepetitionChange | null
  /** Its events from today on. */
  upcomingEvents: number
  /** Among them, those changed on their own (D21). */
  ownEvents: number
}

/** A kind and its repetitions, as the page groups them. */
export interface RepetitionGroup {
  kind: { id: number; name: string; color: string; wholeDays: boolean; durationDays: number }
  rows: RepetitionRow[]
}
