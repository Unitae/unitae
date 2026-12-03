import { formatGroupName } from '~/shared/utils/format-group-name'

// A duty is held by a person, a publisher group or a text (spec D13): at most one (Item_assignee_check).

/** Its holder when it is not a person, as its readers show it. */
export type DutyHolder = { kind: 'group'; id: number; name: string } | { kind: 'text'; text: string }

/** A duty as the database has it: a reader that forgets one of the three would take a group's duty for an open one. */
export interface HolderColumns {
  assigneeId: number | null
  assigneeGroupId: number | null
  assigneeText: string | null
}

/** Whether somebody holds the duty: a person, a group or a text. */
export function isDutyHeld(duty: HolderColumns): boolean {
  return duty.assigneeId != null || duty.assigneeGroupId != null || duty.assigneeText != null
}

/** The same for a duty a page has been sent: `holder` is absent when a person holds it, or nobody. */
export function isHeldOnPage(duty: { assigneeId: number | null; holder?: DutyHolder }): boolean {
  return duty.assigneeId != null || duty.holder != null
}

/** The duties nobody holds, as a query. */
export const OPEN_DUTY = { assigneeId: null, assigneeGroupId: null, assigneeText: null } as const

/**
 * The duties a person has, as a query: their own, and those of their group as it is now (D24): moving to another, or
 * leaving the congregation (the record keeps its group until it is anonymized), moves what they see.
 */
export const DUTY_HELD_FOR = (memberId: number) => ({
  OR: [{ assigneeId: memberId }, { assigneeGroup: { members: { some: { id: memberId, leftAt: null } } } }],
})

/** What a reader selects to show a duty's group or text (dutyHolder). */
export const DUTY_HOLDER_SELECT = {
  assigneeGroup: { select: { id: true, name: true } },
  assigneeText: true,
} as const

export function dutyHolder(duty: {
  assigneeGroup: { id: number; name: string } | null
  assigneeText: string | null
}): DutyHolder | null {
  if (duty.assigneeGroup != null) return { kind: 'group', id: duty.assigneeGroup.id, name: duty.assigneeGroup.name }
  return duty.assigneeText == null ? null : { kind: 'text', text: duty.assigneeText }
}

/** `{ holder }` to spread on a duty a page reads, nothing when a person or nobody holds it. */
export function withHolder(duty: Parameters<typeof dutyHolder>[0]): { holder?: DutyHolder } {
  const holder = dutyHolder(duty)
  return holder == null ? {} : { holder }
}

/** As it reads everywhere, on screen and on paper: a group in capitals, a text as written (D61: unmarked). */
export const dutyHolderLabel = (holder: DutyHolder): string =>
  holder.kind === 'group' ? formatGroupName(holder.name) : holder.text
