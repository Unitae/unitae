import { sanitizeText } from '~/shared/utils/sanitize-text'

// The free text a duty is given to (spec D13): another congregation's or an outside body's name. One cleaning for
// whoever writes it, the form and the archive restore alike, so a restore keeps exactly what the app would save.

/** The longest text a duty takes. */
export const ASSIGNEE_TEXT_MAX = 120

/** The text as the app keeps it: invisible characters stripped and trimmed; null when nothing is left or not text. */
export function cleanAssigneeText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const cleaned = sanitizeText(value).trim()
  return cleaned === '' ? null : cleaned
}

/**
 * Who held a duty before a write (D13): a person, a group, a text, or no one. Every writer of a duty's holder returns
 * it (assignServicePart, unassignServicePart, assignServiceGroup, assignServiceText), for the audit of holder changes;
 * nothing reads it yet, as whether and how to audit them is still to be decided.
 */
export interface PreviousHolder {
  assigneeId: number | null
  assigneeGroupId: number | null
  assigneeText: string | null
}

export const previousHolder = ({ assigneeId, assigneeGroupId, assigneeText }: PreviousHolder): PreviousHolder => ({
  assigneeId,
  assigneeGroupId,
  assigneeText,
})
