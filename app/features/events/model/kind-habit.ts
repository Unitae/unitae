/** A repetition, as its kind's habit reads it. */
export interface HabitRule {
  id: number
  /** 0 = Sunday. */
  weekDay: number
  startTime: string
  endTime: string
  validFrom: string
  validUntil: string | null
}

/**
 * What a kind's repetitions say of it. A kind has no day or hours of its own (D58, D77): a new event or repetition of it
 * starts from these.
 */
export interface KindHabit {
  /** Its repetitions in force, or to come while none is: those a change to come replaces are not counted twice. */
  count: number
  /** The weekday they share; null when they don't, or there is none. */
  usualDay: number | null
  /** The weekday its latest repetition has or had; null when it never came back. */
  latestDay: number | null
  startTime: string
  endTime: string
}

const DEFAULT_HOURS = { startTime: '19:00', endTime: '21:00' }

const latestFirst = (a: HabitRule, b: HabitRule) => b.validFrom.localeCompare(a.validFrom) || b.id - a.id

/**
 * A kind's habit on `today`, from its repetitions: those in force, else those to come; with neither, the hours and day of
 * the last one that ended, and no usual day. The hours are the latest one's, 19:00 to 21:00 for a kind that never came
 * back (user, 2026-12-02).
 */
export function kindHabit(rules: HabitRule[], today: string): KindHabit {
  const inForce = rules.filter(rule => rule.validFrom <= today && (rule.validUntil == null || rule.validUntil >= today))
  const current = inForce.length > 0 ? inForce : rules.filter(rule => rule.validFrom > today)
  const [latest] = [...(current.length > 0 ? current : rules)].sort(latestFirst)
  const days = new Set(current.map(rule => rule.weekDay))
  const [day] = days
  return {
    count: current.length,
    usualDay: days.size === 1 && day !== undefined ? day : null,
    latestDay: latest?.weekDay ?? null,
    startTime: latest?.startTime ?? DEFAULT_HOURS.startTime,
    endTime: latest?.endTime ?? DEFAULT_HOURS.endTime,
  }
}
