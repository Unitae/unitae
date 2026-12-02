/**
 * What a repetition holds for its events (spec D55): its answers to its kind's questions, by question id, and the people
 * of its kind's in-form duties (D59), by the duty's template item id. Stored as JSON on the repetition
 * (`RecurrenceRule.fieldValues`, `assignees`); a person, like an event's answer, is a member id.
 */
export interface RuleAnswer {
  value: string
  memberId: number | null
}

export type RuleAnswers = Record<number, RuleAnswer>

export type RuleAssignees = Record<number, number>

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0

const entries = (stored: unknown): [number, unknown][] =>
  stored != null && typeof stored === 'object' && !Array.isArray(stored)
    ? Object.entries(stored).flatMap(([key, value]) => {
        const id = Number(key)
        return isId(id) ? [[id, value] as [number, unknown]] : []
      })
    : []

/** A repetition's stored answers, read defensively: anything not an answer (a restored or hand-edited row) is left out. */
export function readRuleAnswers(stored: unknown): RuleAnswers {
  const answers: RuleAnswers = {}
  for (const [fieldId, raw] of entries(stored)) {
    if (raw == null || typeof raw !== 'object') continue
    const { value, memberId } = raw as { value?: unknown; memberId?: unknown }
    const member = isId(memberId) ? memberId : null
    if (typeof value !== 'string' && member == null) continue
    answers[fieldId] = { value: typeof value === 'string' ? value : '', memberId: member }
  }
  return answers
}

/** A repetition's stored in-form assignees, read defensively: a slot naming no member id is left out. */
export function readRuleAssignees(stored: unknown): RuleAssignees {
  const assignees: RuleAssignees = {}
  for (const [templateItemId, memberId] of entries(stored)) {
    if (isId(memberId)) assignees[templateItemId] = memberId
  }
  return assignees
}
