import type { Prisma } from '~/database/generated/client'
import { roomLabel } from '~/features/events/model/part-places'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { ITEM_SLOT, type PartRoleKind } from '~/features/events/server/allowed-roles.server'
import { templateItemsOf } from '~/features/events/server/item-projection.server'
import { holdInRooms } from '~/features/events/server/part-room-writes.server'
import type { CreatedProgramme, CreationContext } from '~/features/events/server/programme-creation.server'
import { eventScheduleId, eventScheduleOfTemplate, eventSchedulesOf } from '~/features/events/server/schedules.server'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// Copying a template's programme onto an event: when a programme is created, when a meeting created ahead still without
// one receives it, and when the recurring-events job gives its meetings their kind's schedules.

export interface TemplateWithRelations {
  id: number
  name: string
  weekDay: number | null
  /** How far the template's events exist or were left out on purpose (see recurring-events). */
  generatedUntil?: string | null
  startTime: string
  endTime: string
  /** Its events last whole days, this many by default (D14). */
  wholeDays: boolean
  durationDays: number
  parts: {
    id: number
    name: string
    section: string
    track: string
    trackOrder: number | null
    order: number
    durationMin: number | null
    allowExternalSpeaker: boolean
    speakerLabel: string | null
    readerLabel: string | null
    presetId: number | null
    allowedRoles: { roleId: number; asKind: string }[]
    /** The rooms it is held in (none read as the main room alone). */
    rooms?: { room: { name: string | null; key: string | null; order: number } }[]
  }[]
  serviceParts: {
    id: number
    name: string
    order: number
    allowedRoles: { roleId: number }[]
    /** The duties template it belongs to: a meeting gets one schedule per template (user, 2026-11-27). */
    scheduleTemplateId?: number | null
  }[]
  /** Every duties template the kind uses, in its order, empty ones included (kindTemplate). */
  dutiesTemplateIds?: number[]
}

/**
 * The template counts isAwaitingProgramme needs: whether it has a programme to give. They follow the copy's rule
 * (kindTemplate): its first programme template's parts, every duties template's services, and its own rows not placed
 * in a template yet.
 */
export const TEMPLATE_PROGRAMME_COUNT = {
  _count: {
    select: { parts: { where: { scheduleTemplateId: null } }, serviceParts: { where: { scheduleTemplateId: null } } },
  },
  scheduleTemplates: {
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplate: { select: { kind: true, _count: { select: { parts: true, serviceParts: true } } } } },
  },
} satisfies Prisma.EventTemplateInclude

const PARTS = {
  orderBy: [{ order: 'asc' }, { id: 'asc' }],
  include: { allowedRoles: true, rooms: { include: { room: true } } },
} satisfies Prisma.EventTemplate$partsArgs
const SERVICES = {
  orderBy: [{ order: 'asc' }, { id: 'asc' }],
  include: { allowedRoles: true },
} satisfies Prisma.EventTemplate$servicePartsArgs

/**
 * What a new meeting of the kind copies (6b-0): the items of the schedule templates it uses, in their order, and any of
 * the kind's own not placed in one yet (its writers leave that to syncTemplateScheduleTemplates).
 */
export const TEMPLATE_INCLUDE = {
  parts: { ...PARTS, where: { scheduleTemplateId: null } },
  serviceParts: { ...SERVICES, where: { scheduleTemplateId: null } },
  scheduleTemplates: {
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplate: { select: { id: true, kind: true, parts: PARTS, serviceParts: SERVICES } } },
  },
} satisfies Prisma.EventTemplateInclude

type LoadedKind = Prisma.EventTemplateGetPayload<{ include: typeof TEMPLATE_INCLUDE }>

/**
 * A kind as loaded with TEMPLATE_INCLUDE, its items those of its first programme template (an event holds one
 * programme) and of every duties template, in the kind's order (one schedule each, user 2026-11-27), then the kind's
 * not placed yet, the services among them with its first duties template: the rule its counts follow too
 * (TEMPLATE_PROGRAMME_COUNT, programmeTemplate).
 */
export function kindTemplate<T extends LoadedKind>(loaded: T): Omit<T, 'scheduleTemplates'> & TemplateWithRelations {
  // A kind read without its links (an older caller, a test's stub) has only its own items.
  const { scheduleTemplates = [], ...kind } = loaded
  const first = (sort: string) => scheduleTemplates.find(link => link.scheduleTemplate.kind === sort)?.scheduleTemplate
  const byOrder = (a: { order: number; id: number }, b: { order: number; id: number }) =>
    a.order - b.order || a.id - b.id
  const duties = scheduleTemplates.filter(link => link.scheduleTemplate.kind === ScheduleKind.Duty)
  const firstDuties = duties[0]?.scheduleTemplate.id ?? null
  return {
    ...kind,
    dutiesTemplateIds: duties.map(link => link.scheduleTemplate.id),
    parts: [...(first(ScheduleKind.Programme)?.parts ?? []), ...kind.parts].sort(byOrder),
    serviceParts: [
      ...duties.flatMap(link => [...link.scheduleTemplate.serviceParts].sort(byOrder)),
      ...[...kind.serviceParts].sort(byOrder).map(service => ({ ...service, scheduleTemplateId: firstDuties })),
    ],
  }
}

/**
 * Locks template rows before reading which days already have their events: in id order, like the recurring-events job,
 * so the two never wait on each other in a cycle. There is no unique key on (template, day).
 */
export async function lockTemplates(db: TransactionClient, templateIds: number[], congregationId: number) {
  await db.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ANY(${templateIds}) AND "congregationId" = ${congregationId} ORDER BY "id" FOR UPDATE`
}

/**
 * Gives an event its template's programme, audited as the event's creation: on a new event, and on a meeting created
 * ahead still without one, which is reused rather than doubled.
 */
export async function giveProgramme(
  db: TransactionClient,
  template: TemplateWithRelations,
  eventId: number,
  day: string,
  ctx: CreationContext,
  { reused = false }: { reused?: boolean } = {},
): Promise<CreatedProgramme> {
  await writeKindSchedules(db, template, eventId, ctx.congregationId)
  // Awaited, in the same transaction: the record of who created it stands or falls with the programme.
  await auditInTransaction(db, {
    action: AuditAction.EventCreated,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'Event',
    entityId: eventId,
    // `reused`: the meeting existed, created ahead; this gave it its programme.
    metadata: reused ? { templateId: template.id, day, reused: true } : { templateId: template.id, day },
  })
  return { id: eventId, templateId: template.id, day }
}

/**
 * Writes the kind's schedules onto an event: its parts in order and its services, with who may take each. The event
 * records when it received them (`schedulesGivenAt`, D71), so the job never refills one whose schedules were removed on
 * purpose (D65). Not audited: giveProgramme records a person's giving; the recurring-events job's has no entry of its
 * own, only its « N réunions créées » (user, 2026-12-01).
 */
export async function writeKindSchedules(
  db: TransactionClient,
  template: TemplateWithRelations,
  eventId: number,
  congregationId: number,
): Promise<void> {
  const event = { id: eventId }
  // Its parts go into the event's programme, made from the kind's; its services into one schedule per duties template
  // they come from (user, 2026-11-27), those of none into the event's duties schedule.
  // Read once, before any is made, as eventSchedulesOf does: on an event holding none, every schedule this action
  // brings takes the event's status; beside one it holds, they start as drafts (D52).
  const takeEventStatus = (await db.schedule.count({ where: { eventId, congregationId } })) === 0
  const { programme: programmeId } = await eventSchedulesOf(
    db,
    eventId,
    template.parts.length > 0 ? [ScheduleKind.Programme] : [],
    congregationId,
  )
  await writeTemplateItems(
    db,
    { eventId: event.id, programmeId, dutiesId: null, parts: template.parts, services: [] },
    congregationId,
  )
  const groups = byDutiesTemplate(template.serviceParts)
  const first = [...groups.keys()][0]
  // Every duties template the kind uses, empty ones too: a schedule from one of them is that template's, never adopted.
  const used = template.dutiesTemplateIds ?? [...groups.keys()].flatMap(id => (id == null ? [] : [id]))
  for (const [scheduleTemplateId, services] of groups) {
    // The first template's services fill a duties schedule the meeting already holds from none of its kind's duties
    // templates (a meeting created ahead, given one by hand), as they did before a kind could use several.
    const adopt = scheduleTemplateId != null && scheduleTemplateId === first ? used : undefined
    const dutiesId =
      scheduleTemplateId == null
        ? await eventScheduleId(db, eventId, ScheduleKind.Duty, congregationId, { takeEventStatus })
        : await eventScheduleOfTemplate(db, eventId, scheduleTemplateId, congregationId, { takeEventStatus, adopt })
    await writeTemplateItems(
      db,
      { eventId: event.id, programmeId: null, dutiesId, parts: [], services },
      congregationId,
    )
  }

  await db.event.updateMany({ where: { id: event.id, congregationId }, data: { schedulesGivenAt: new Date() } })
}

/**
 * Writes a template's parts into the event's programme schedule and its duties into its duty schedule, each with who
 * may take it: for giving a programme, and for adding one schedule from its template (addSchedule).
 */
export async function writeTemplateItems(
  db: TransactionClient,
  {
    eventId,
    programmeId,
    dutiesId,
    parts,
    services,
  }: {
    eventId: number
    programmeId: number | null
    dutiesId: number | null
    parts: TemplateWithRelations['parts']
    services: TemplateWithRelations['serviceParts']
  },
  congregationId: number,
) {
  // Each item points at the template item its template part or service is mirrored into (plan T12).
  const templates = await templateItemsOf(
    db,
    { partIds: parts.map(part => part.id), serviceIds: services.map(service => service.id) },
    congregationId,
  )
  for (const part of parts) {
    const { place, others } = placesOf(part)
    const assignment = await db.item.create({
      data: {
        eventId: eventId,
        scheduleId: programmeId,
        templateItemId: templates.parts.get(part.id) ?? null,
        name: part.name,
        section: part.section,
        track: place.track,
        trackOrder: place.trackOrder,
        order: part.order,
        durationMin: part.durationMin,
        allowExternalSpeaker: part.allowExternalSpeaker,
        speakerLabel: part.speakerLabel,
        readerLabel: part.readerLabel,
        // Carried, not denormalized-and-frozen like the labels above: the preset row itself stays the source of
        // truth for the share message, so an improved wording reaches assignments that already exist.
        presetId: part.presetId,
        congregationId,
      },
    })
    if (programmeId != null && others.length > 0) {
      await holdInRooms(db, { id: assignment.id, scheduleId: programmeId }, others, congregationId)
    }
    if (part.allowedRoles.length > 0) {
      await db.itemAllowedRole.createMany({
        data: part.allowedRoles.map(role => ({
          itemId: assignment.id,
          roleId: role.roleId,
          slot: ITEM_SLOT[role.asKind as PartRoleKind],
          congregationId,
        })),
        skipDuplicates: true,
      })
    }
  }

  // Whether each duty may go to a group or to free text: its template item's, copied like its allowed roles (D61).
  const holders = await holderKindsOf(db, [...templates.services.values()], congregationId)
  for (const service of services) {
    const templateItemId = templates.services.get(service.id) ?? null
    const assignment = await db.item.create({
      data: {
        eventId: eventId,
        scheduleId: dutiesId,
        templateItemId,
        name: service.name,
        order: service.order,
        ...(templateItemId == null ? {} : holders.get(templateItemId)),
        congregationId,
      },
    })
    if (service.allowedRoles.length > 0) {
      await db.itemAllowedRole.createMany({
        data: service.allowedRoles.map(role => ({
          itemId: assignment.id,
          slot: 'main',
          roleId: role.roleId,
          congregationId,
        })),
        skipDuplicates: true,
      })
    }
  }
}

/** Whether each template item's duty may go to a group or to free text (D61). */
async function holderKindsOf(db: TransactionClient, templateItemIds: number[], congregationId: number) {
  if (templateItemIds.length === 0) return new Map<number, { allowsGroup: boolean; allowsText: boolean }>()
  const rows = await db.templateItem.findMany({
    where: { id: { in: templateItemIds }, congregationId },
    select: { id: true, allowsGroup: true, allowsText: true },
  })
  return new Map(rows.map(({ id, ...kinds }) => [id, kinds]))
}

/** The services by the duties template they come from, in the order they come: one schedule each. */
function byDutiesTemplate(services: TemplateWithRelations['serviceParts']) {
  const groups = new Map<number | null, TemplateWithRelations['serviceParts']>()
  for (const service of services) {
    const key = service.scheduleTemplateId ?? null
    groups.set(key, [...(groups.get(key) ?? []), service])
  }
  return groups
}

/**
 * Where a template part goes on a meeting: once for the whole congregation, or once held in each room it is in
 * (parallel rooms R4): its item in its main room's place, as its first copy was, and its other rooms beside it. A main
 * room without a name is written « Salle principale » in the writer's language, as the editor always wrote it.
 */
function placesOf(part: TemplateWithRelations['parts'][number]): {
  place: { track: string; trackOrder: number | null }
  others: { name: string; order: number }[]
} {
  const rooms = [...(part.rooms ?? [])].map(row => row.room).sort((a, b) => a.order - b.order)
  if (rooms.length <= 1)
    return {
      place: { track: rooms.length === 0 ? part.track : '', trackOrder: rooms.length === 0 ? part.trackOrder : null },
      others: [],
    }
  const [main, ...others] = rooms as [(typeof rooms)[number], ...typeof rooms]
  return {
    place: { track: roomLabel({ name: main.name, isMain: main.key === 'main' }), trackOrder: main.order + 1 },
    others: others.map(room => ({
      name: roomLabel({ name: room.name, isMain: room.key === 'main' }),
      order: room.order,
    })),
  }
}
