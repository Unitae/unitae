import type { BulkPublishPreview, PreviewSchedule } from '~/features/events/model/bulk-publish-preview.type'
import { type HolderColumns, isDutyHeld } from '~/features/events/model/duty-holder'
import { isAwaitingProgramme, programmeTemplate } from '~/features/events/model/empty-meetings'
import { EventStatus } from '~/features/events/model/event-status.type'
import { itemsPerRoom } from '~/features/events/model/part-rooms'
import { type EventPageRights, mayOpenEvent, maySeeSchedule } from '~/features/events/model/programme-access'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import { unfilledSlots } from '~/features/events/model/unfilled-slots'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'
import { publishableScheduleIds } from './event-publishing.server'
import { scheduleRefusal } from './event-status.policy'
import { TEMPLATE_PROGRAMME_COUNT } from './give-programme.server'
import { MIXED_ITEM_ORDER } from './item-projection.server'
import { ITEM_ROOMS } from './item-rooms.queries'
import { scheduleRightsFor } from './schedule-rights.server'
import { programmeCountsOf } from './template-item-reads.server'

// What bulk « Publier » announces before it runs (design round A, « TourA-Publier-Lot »): each draft schedule of the
// selection in the bucket publishEvent puts it in, by the same rights (publishableScheduleIds) and the same refusals
// (scheduleRefusal). A read: the selection may change before the person confirms, and the toast after publishing
// stays what happened. Only what the event page would show its reader (D45): a meeting they may not open, or a draft
// schedule they may not see, is left out, not even named.

export async function bulkPublishPreview(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  userId: number,
  eventIds: readonly number[],
  congregationId: number,
): Promise<BulkPublishPreview> {
  const preview: BulkPublishPreview = {
    publish: [],
    notYours: [],
    conflicts: [],
    empty: [],
    awaiting: [],
    events: { publish: [], awaiting: [], notYours: [] },
  }
  if (eventIds.length === 0) return preview
  const events = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId },
    select: {
      id: true,
      name: true,
      startDate: true,
      status: true,
      templateId: true,
      template: { select: { key: true, ...TEMPLATE_PROGRAMME_COUNT } },
      schedules: {
        where: { status: ScheduleStatus.Draft },
        select: {
          id: true,
          name: true,
          kind: true,
          status: true,
          scheduleTemplateId: true,
          scheduleTemplate: { select: { responsibleRole: { select: { key: true, name: true } } } },
          items: {
            select: {
              id: true,
              name: true,
              hasConflict: true,
              assigneeId: true,
              assigneeGroupId: true,
              assigneeText: true,
              assistantId: true,
              externalSpeakerId: true,
              preset: { select: { hasReaderSlot: true } },
              ...ITEM_ROOMS,
            },
            orderBy: MIXED_ITEM_ORDER,
          },
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
      // biome-ignore lint/style/useNamingConvention: Prisma aggregate field
      _count: { select: { schedules: true } },
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  })
  const mine = await publishableScheduleIds(db, can, userId, eventIds, congregationId)
  // The event page's rights, many events at once: what it opens, which drafts it shows, who publishes a bare meeting.
  const { rightsOf } = await scheduleRightsFor(db, can, userId, events, congregationId)
  const pageRights = (id: number): EventPageRights => {
    const rights = rightsOf.get(id)
    return {
      canEdit: rights?.canEdit === true,
      canPublish: rights?.canPublish === true,
      canAssign: rights?.canAssignParts === true,
      // Opening asks for some duties schedule; each draft is then judged alone (fillsDuties, below).
      canAssignService: rights?.opensForDuties === true,
    }
  }

  for (const event of events) {
    const rights = pageRights(event.id)
    if (!mayOpenEvent(event.status, rights)) continue
    const meeting = { eventId: event.id, eventName: event.name, startDate: event.startDate }
    if (event._count.schedules === 0) {
      if (event.status === EventStatus.Released) continue
      const whole = { id: event.id, name: event.name, startDate: event.startDate }
      if (!rights.canPublish) preview.events.notYours.push(whole)
      else if (
        isAwaitingProgramme({
          parts: 0,
          services: 0,
          template: programmeTemplate(programmeCountsOf(event.template)),
        })
      ) {
        preview.events.awaiting.push(whole)
      } else preview.events.publish.push(whole)
      continue
    }
    // A draft duties schedule reaches its own responsible only: a meeting may hold several, each someone else's.
    const fillsThis = (each: { id: number; kind: string }) =>
      each.kind === ScheduleKind.Duty
        ? rightsOf.get(event.id)?.canAssignServices === true ||
          (rightsOf.get(event.id)?.fillsDuties.includes(each.id) ?? false)
        : undefined
    for (const schedule of event.schedules.filter(each => maySeeSchedule(each, rights, fillsThis(each)))) {
      const named: PreviewSchedule = {
        id: schedule.id,
        name: schedule.name,
        kind: schedule.kind as ScheduleKind,
        ...meeting,
      }
      if (!mine.has(schedule.id)) {
        preview.notYours.push({ ...named, responsible: schedule.scheduleTemplate?.responsibleRole ?? null })
        continue
      }
      const fromTemplate = schedule.scheduleTemplateId != null
      // A part held in several rooms is a part in each (parallel rooms): its open rooms and conflicts all count.
      const items = itemsPerRoom(schedule.items)
      const refusal = scheduleRefusal({ kind: schedule.kind, items, fromTemplate }, programmeCountsOf(event.template))
      switch (refusal) {
        case 'awaiting':
          preview.awaiting.push(named)
          break
        case 'empty':
          preview.empty.push(named)
          break
        case 'conflicts':
          preview.conflicts.push({
            ...named,
            away: items.filter(item => item.hasConflict).map(item => item.name),
          })
          break
        case null:
          preview.publish.push({ ...named, unfilled: unfilledOf(schedule.kind, items) })
          break
        default:
          // A refusal added to scheduleRefusal must get its bucket here.
          refusal satisfies never
      }
    }
  }
  return preview
}

type PreviewItem = HolderColumns & {
  name: string
  hasConflict: boolean
  assistantId: number | null
  externalSpeakerId: number | null
  preset: { hasReaderSlot: boolean } | null
}

function unfilledOf(kind: string, items: PreviewItem[]) {
  const counts =
    kind === 'programme'
      ? unfilledSlots({ parts: items, services: [] })
      : unfilledSlots({ parts: [], services: items.map(item => ({ held: isDutyHeld(item) })) })
  return counts.programme + counts.duty
}
