import { formatGroupName } from '~/shared/utils/format-group-name'

// A duty is held by a person, a publisher group or a text (spec D13): at most one (Item_assignee_check).

/** Its holder when it is not a person, as its readers show it. */
export type DutyHolder = { kind: 'group'; id: number; name: string } | { kind: 'text'; text: string }

/** Who a duty is given to, as its form posts it. */
export type GivenHolder =
  | { kind: 'none' }
  | { kind: 'person'; id: number }
  | { kind: 'group'; id: number }
  | { kind: 'text'; text: string }

/** Who is told of a duty given: its person, or its group's leaders; a text says nothing about itself. */
export const holderColumns = (holder: GivenHolder): HolderColumns => ({
  assigneeId: holder.kind === 'person' ? holder.id : null,
  assigneeGroupId: holder.kind === 'group' ? holder.id : null,
  assigneeText: holder.kind === 'text' ? holder.text : null,
})

/** An id, within what the database holds. */
const ID = /^[1-9]\d{0,8}$/

/** The one value of a duty's picker: a person's id, « group:3 », « text:… », nothing. */
export function dutyHolderValue(holder: GivenHolder): string {
  switch (holder.kind) {
    case 'none':
      return ''
    case 'person':
      return String(holder.id)
    case 'group':
      return `group:${holder.id}`
    case 'text':
      return `text:${holder.text}`
  }
}

/** The holder a picker's value names; null for one it cannot have written. */
export function readDutyHolderValue(value: string | undefined): GivenHolder | null {
  if (value == null || value === '' || value === 'none') return { kind: 'none' }
  if (value.startsWith('text:')) return { kind: 'text', text: value.slice('text:'.length) }
  if (value.startsWith('group:')) {
    const id = value.slice('group:'.length)
    return ID.test(id) ? { kind: 'group', id: Number(id) } : null
  }
  return ID.test(value) ? { kind: 'person', id: Number(value) } : null
}

/** Whether a duty may go to a publisher group, or to a text, beside a person (D61). */
export interface DutyHolderKinds {
  allowsGroup: boolean
  allowsText: boolean
}

/** A group a duty may go to, as the picker offers it. */
export interface DutyGroup {
  id: number
  name: string
  responsible: { firstname: string | null; lastname: string | null }
  members: number
}

/** What a duty's page adds to it: its group or text, and what it allows beside a person, each only when there is one. */
export interface DutyOnPage {
  holder?: DutyHolder
  allowsGroup?: true
  allowsText?: true
}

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

/** `{ holder }` to spread on a duty a document reads, nothing when a person or nobody holds it. */
export function withHolder(duty: Parameters<typeof dutyHolder>[0]): { holder?: DutyHolder } {
  const holder = dutyHolder(duty)
  return holder == null ? {} : { holder }
}

/** The same for an event's page, with what the duty allows. */
export function withDuty(duty: Parameters<typeof dutyHolder>[0] & DutyHolderKinds): DutyOnPage {
  return {
    ...withHolder(duty),
    ...(duty.allowsGroup && { allowsGroup: true }),
    ...(duty.allowsText && { allowsText: true }),
  }
}

/** As it reads everywhere, on screen and on paper: a group in capitals, a text as written (D61: unmarked). */
export const dutyHolderLabel = (holder: DutyHolder): string =>
  holder.kind === 'group' ? formatGroupName(holder.name) : holder.text
