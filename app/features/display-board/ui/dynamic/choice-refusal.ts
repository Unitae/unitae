// Where a refused save shows: on the field still missing a choice, the type first, then the schedule. A refusal
// with nothing missing (a text too long, say) lands on the type, so it is never shown nowhere.

export type RefusedField = 'kind' | 'schedule'

/** The field a refusal is shown on, or null when nothing was refused. */
export function refusedField(
  error: string | undefined,
  { typeMissing, scheduleMissing }: { typeMissing: boolean; scheduleMissing: boolean },
): RefusedField | null {
  if (!error) return null
  return scheduleMissing && !typeMissing ? 'schedule' : 'kind'
}
