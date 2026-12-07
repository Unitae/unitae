import { itemsPerRoom } from '~/features/events/model/part-rooms'
import {
  type CadenceEntry,
  type CadenceHelperResult,
  cadenceStatusOf,
  latestDate,
  normalize,
  PROGRAMME_SCHEDULE_SELECT,
} from '~/features/events/server/cadence-shared.server'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { PART_ITEMS } from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS } from '~/features/events/server/item-rooms.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EXTERNAL_SPEAKER_LABEL_SELECT, externalSpeakerLabel } from '~/shared/utils/external-speaker-label'
import { formatPersonName } from '~/shared/utils/format-person-name'

export type { CadenceEntry }

type Options = {
  externalSpeakerId: number
  event: { templateId: number | null; id: number; startDate: Date }
  congregationId: number
  /** Whoever is choosing: the events they may not see are no turn of anyone's. */
  viewer: EventViewer
  partName: string
  partSection: string
  pastCount: number
  futureCount: number
}

// Sibling of listUserCadence for external-speaker assignments. Same event-side
// query pattern (anchored on Event.templateId + normalized partName +
// partSection) but the "assigned" check follows the historical part row's
// externalSpeakerId. Tooltip name resolves to whoever was on the slot on that
// instance — could be another external speaker OR an in-house assignee.
export async function listExternalSpeakerCadence(
  db: TransactionClient,
  { externalSpeakerId, event, congregationId, viewer, partName, partSection, pastCount, futureCount }: Options,
): Promise<CadenceHelperResult> {
  if (event.templateId == null) return { past: [], future: [], hasHistory: false, lastAssignedAt: null }

  const partsSelect = {
    where: PART_ITEMS,
    select: {
      id: true,
      name: true,
      section: true,
      assigneeId: true,
      externalSpeakerId: true,
      assignee: { select: { firstname: true, lastname: true } },
      externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
      // Each room's people (parallel rooms): a part held in several rooms reads as one copy per room.
      rooms: {
        select: {
          ...ITEM_ROOMS.rooms.select,
          assignee: { select: { firstname: true, lastname: true } },
          externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
        },
      },
    },
  } as const

  const commonWhere = { templateId: event.templateId, congregationId, ...seenBy(viewer) }
  const rowSelect = {
    id: true,
    startDate: true,
    ...PROGRAMME_SCHEDULE_SELECT,
    items: partsSelect,
  } as const

  // One query at a time: the transaction client runs one query at a time.
  const pastRows = await db.event.findMany({
    where: { ...commonWhere, startDate: { lt: event.startDate } },
    orderBy: { startDate: 'desc' },
    take: pastCount,
    select: rowSelect,
  })
  const futureRows = await db.event.findMany({
    where: { ...commonWhere, startDate: { gt: event.startDate } },
    orderBy: { startDate: 'asc' },
    take: futureCount,
    select: rowSelect,
  })
  const historicalAssignments = await db.item.findMany({
    where: {
      event: { ...commonWhere, startDate: { lt: event.startDate } },
      // Given in one of its rooms (parallel rooms).
      OR: [{ externalSpeakerId }, { rooms: { some: { externalSpeakerId } } }],
      ...PART_ITEMS,
    },
    select: { name: true, section: true, event: { select: { startDate: true } } },
  })

  const targetName = normalize(partName)
  const targetSection = normalize(partSection)
  type PartRow = (typeof pastRows)[number]['items'][number]
  // Prefer the external speaker on this row even if their name is empty —
  // the FK is the identity signal, not the display string. Fall back to
  // the in-house assignee for rows where the slot was covered internally.
  const nameOf = (p: PartRow): string | null => {
    if (p.externalSpeakerId != null) return p.externalSpeaker ? externalSpeakerLabel(p.externalSpeaker) : null
    if (p.assigneeId != null) return p.assignee ? formatPersonName(p.assignee, '') || null : null
    return null
  }
  const toEntry = (row: (typeof pastRows)[number]): CadenceEntry => {
    const matches = itemsPerRoom(row.items).filter(
      p => normalize(p.name) === targetName && normalize(p.section) === targetSection,
    )
    const person = matches.map(nameOf).find(n => n != null)
    return {
      date: row.startDate.toISOString(),
      assigned: matches.some(p => p.externalSpeakerId === externalSpeakerId),
      personName: person ?? null,
      status: cadenceStatusOf(row),
    }
  }

  const history = historicalAssignments.filter(
    a => normalize(a.name) === targetName && normalize(a.section) === targetSection,
  )

  return {
    past: pastRows.map(toEntry).reverse(),
    future: futureRows.map(toEntry),
    hasHistory: history.length > 0,
    lastAssignedAt: latestDate(history.map(a => a.event.startDate)),
  }
}
