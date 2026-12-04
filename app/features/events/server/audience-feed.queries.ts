import type { Prisma } from '~/database/generated/client'
import { type EventViewer, visibleTo } from '~/features/events/server/event-visibility.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** A private event a reader is in the audience of, with the answers its documents show (D81). */
export interface AudienceEvent {
  id: number
  name: string
  startDate: Date
  endDate: Date
  allDay: boolean
  updatedAt: Date
  answers: {
    label: string
    type: string
    value: string
    member: { firstname: string | null; lastname: string | null; anonymizedAt: Date | null } | null
  }[]
}

/**
 * The private events from `since` that `viewer` is in the audience of: of one of their groups, of a role they hold, or
 * naming them, once members may see them (D81). Never one for everyone: those are not « theirs ». Who prepares the
 * programmes is read as anyone: their calendar holds their own audiences, not every private event.
 */
export async function audienceEventsOf(
  db: TransactionClient,
  viewer: Extract<EventViewer, { prepares: false }>,
  congregationId: number,
  since: Date,
): Promise<AudienceEvent[]> {
  const ways: Prisma.EventAudienceWhereInput[] = []
  if (viewer.groupIds.length > 0) ways.push({ groupId: { in: [...viewer.groupIds] } })
  if (viewer.roleIds.length > 0) ways.push({ roleId: { in: [...viewer.roleIds] } })
  if (viewer.memberId != null) ways.push({ memberId: viewer.memberId })
  if (ways.length === 0) return []
  const rows = await db.event.findMany({
    where: {
      ...visibleTo(viewer),
      congregationId,
      startDate: { gte: since },
      audience: { some: { OR: ways } },
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      startDate: true,
      endDate: true,
      allDay: true,
      updatedAt: true,
      templateId: true,
      fieldValues: {
        where: { field: { showOnDocuments: true } },
        select: {
          value: true,
          updatedAt: true,
          field: { select: { id: true, name: true, type: true, order: true, eventKindId: true } },
          member: { select: { firstname: true, lastname: true, anonymizedAt: true } },
        },
      },
    },
  })
  return rows.map(({ templateId, fieldValues, ...event }) => {
    // Answers to another kind's questions stay stored after « Changer le type »: only this kind's are shown.
    const shown = fieldValues.filter(answer => answer.field.eventKindId === templateId)
    return {
      ...event,
      // Its last change, its answers' included, as the board dates a document: a calendar then takes a changed answer.
      updatedAt: new Date(Math.max(event.updatedAt.getTime(), ...shown.map(answer => answer.updatedAt.getTime()))),
      answers: shown
        .sort((a, b) => a.field.order - b.field.order || a.field.id - b.field.id)
        .map(answer => ({
          label: answer.field.name,
          type: answer.field.type,
          value: answer.value,
          member: answer.member,
        })),
    }
  })
}
