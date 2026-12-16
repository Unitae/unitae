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
 * What a kind's repetitions say of it. A kind has no day or hours of its own: a new event or repetition of it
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
 * back.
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

/**
 * The hours of a kind's meeting on `day` (`YYYY-MM-DD`): those of its repetition on that weekday in force that day, the
 * latest when several are; else those of its repetition on that weekday closest in time, as a congregation arriving in
 * Unitae repeats from then on the meetings it already held, or as it held them before it stopped. Null when no repetition
 * is on that weekday: nobody knows them, and adding a meeting asks for them.
 */
export function hoursOn(rules: HabitRule[], day: string): { startTime: string; endTime: string } | null {
  const closest = closestOn(rules, day)
  return closest ? { startTime: closest.rule.startTime, endTime: closest.rule.endTime } : null
}

/**
 * The kind's repetition on `day`'s weekday that `day` is closest to, with how far it lies (0 when in force that day; in
 * milliseconds, only ever compared): in force first, the latest when several are, else the nearest in time.
 */
export function closestOn(rules: HabitRule[], day: string): { rule: HabitRule; distance: number } | undefined {
  const held = heldOn(rules, day)
  if (held) return { rule: held, distance: 0 }
  const weekDay = new Date(`${day}T12:00:00Z`).getUTCDay()
  const [rule] = rules
    .filter(candidate => candidate.weekDay === weekDay)
    .sort((a, b) => distance(a, day) - distance(b, day) || latestFirst(a, b))
  return rule ? { rule, distance: distance(rule, day) } : undefined
}

/** How far `day` lies from a repetition it falls outside of, in milliseconds: only ever compared. */
function distance(rule: HabitRule, day: string): number {
  const apart = (from: string, to: string) => Math.abs(Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`))
  return day < rule.validFrom ? apart(day, rule.validFrom) : apart(rule.validUntil ?? day, day)
}

/** The kind's repetition on `day`'s weekday in force that day, the latest when several are; undefined when none is. */
function heldOn(rules: HabitRule[], day: string): HabitRule | undefined {
  const weekDay = new Date(`${day}T12:00:00Z`).getUTCDay()
  return rules
    .filter(
      rule => rule.weekDay === weekDay && rule.validFrom <= day && (rule.validUntil == null || rule.validUntil >= day),
    )
    .sort(latestFirst)[0]
}
