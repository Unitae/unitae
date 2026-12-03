import type { NoticeRoom } from '~/features/events/model/part-rooms'

// Who is told when a schedule is published, or a published one deleted.

export const ASSIGNMENT_SELECT = {
  id: true,
  name: true,
  hasConflict: true,
  assigneeId: true,
  assistantId: true,
  // Each room's people and conflict (parallel rooms): read as a line per room by assignmentLines.
  rooms: {
    select: { assigneeId: true, assistantId: true, hasConflict: true, room: { select: { name: true, key: true } } },
  },
} as const

// Descriptor for a single publisher who needs an assignment notice: "you are
// assigned" when a schedule is published, "assignment cancelled" when a
// published one is deleted. Computed under the writing tx and fired OUTSIDE it
// by fireReleaseNotifications or fireCancellationNotifications.
export type NotifyTarget = {
  entityType: 'Item'
  entityId: number
  assignmentName: string
  /** The room of a part held in several: the notice names it, as its reader reads it. */
  room?: NoticeRoom
  memberId: number
  role: 'speaker' | 'reader' | 'servant'
}

type PartRow = {
  id: number
  name: string
  hasConflict: boolean
  assigneeId: number | null
  assistantId: number | null
  /** Its room, for a line of a part held in several (assignmentLines): the notice names it. */
  inRoom?: NoticeRoom
}
type ServicePartRow = { id: number; name: string; hasConflict: boolean; assigneeId: number | null }

/** Who a release tells « you are assigned »: each part's speaker and reader, each service's assignee. */
export function computeNotifyTargets(parts: PartRow[], services: ServicePartRow[]): NotifyTarget[] {
  const targets: NotifyTarget[] = []
  for (const part of parts) {
    if (part.assigneeId != null) {
      targets.push({
        entityType: 'Item',
        entityId: part.id,
        assignmentName: part.name,
        room: part.inRoom,
        memberId: part.assigneeId,
        role: 'speaker',
      })
    }
    if (part.assistantId != null) {
      targets.push({
        entityType: 'Item',
        entityId: part.id,
        assignmentName: part.name,
        room: part.inRoom,
        memberId: part.assistantId,
        role: 'reader',
      })
    }
  }
  for (const service of services) {
    if (service.assigneeId != null) {
      targets.push({
        entityType: 'Item',
        entityId: service.id,
        assignmentName: service.name,
        memberId: service.assigneeId,
        role: 'servant',
      })
    }
  }
  return targets
}
