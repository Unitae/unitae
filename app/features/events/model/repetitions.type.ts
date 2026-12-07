/** The repetition that takes over from a row's on a date: shown on that row (« 10:00 à partir du 2 déc. »). */
export interface RepetitionChange {
  id: number
  /** Local day `YYYY-MM-DD` it starts on. */
  validFrom: string
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
}

/** One repetition on the « Évènements récurrents » page. */
export interface RepetitionRow {
  id: number
  /** 0 = Sunday, as on the kinds. */
  weekDay: number
  startTime: string
  endTime: string
  /** Its events' name; null when it names none, the kind's name being shown then. */
  name: string | null
  /** Local days `YYYY-MM-DD`, inclusive; no end while open-ended. */
  validFrom: string
  validUntil: string | null
  /** Its last day is before today. */
  ended: boolean
  /** The repetition taking over from it the day after it ends; only on one in force today. */
  next: RepetitionChange | null
  /** The last day of it and of every change to come; null while the last of them is open-ended. */
  chainEnd: string | null
  /** Its events from today on. */
  upcomingEvents: number
  /** Among them, those changed on their own. */
  ownEvents: number
}

/** A kind and its repetitions, as the page groups them. */
export interface RepetitionGroup {
  kind: { id: number; name: string; color: string; wholeDays: boolean; durationDays: number }
  rows: RepetitionRow[]
}
