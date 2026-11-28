import { partInRoom } from '~/features/events/model/part-rooms'

// Who is told when a schedule is published, or a published one deleted.

// Descriptor for a single publisher who needs an assignment notice: "you are
// assigned" when a schedule is published, "assignment cancelled" when a
// published one is deleted. Computed under the writing tx and fired OUTSIDE it
// by fireReleaseNotifications or fireCancellationNotifications.
export type NotifyTarget = {
  entityType: 'Item'
  entityId: number
  assignmentName: string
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
  inRoom?: string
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
        assignmentName: partInRoom(part.name, part.inRoom),
        memberId: part.assigneeId,
        role: 'speaker',
      })
    }
    if (part.assistantId != null) {
      targets.push({
        entityType: 'Item',
        entityId: part.id,
        assignmentName: partInRoom(part.name, part.inRoom),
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
