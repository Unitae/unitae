import { countsInAverages, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import {
  type Audience,
  type AudienceRefusal,
  FOR_EVERYONE,
  namesNobody,
  sameAudience,
} from '~/features/events/model/audience'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

// Who an event, a repetition's events or a kind's new events are for: read, checked and written. The
// one rule saying who sees what is seenBy (event-visibility.server).

/** Whose audience: an event's, a repetition's, or a kind's default. */
export type AudienceHolder = { eventId: number } | { recurrenceRuleId: number } | { eventKindId: number }

interface AudienceWriteContext {
  congregationId: number
  actorId: number
}

const ROWS = {
  restricted: true,
  audience: { select: { id: true, groupId: true, roleId: true, memberId: true }, orderBy: { id: 'asc' } },
} as const

interface Stored {
  restricted: boolean
  audience: { id: number; groupId: number | null; roleId: number | null; memberId: number | null }[]
}

/** As stored: rows without their mark still restrict, private by mistake rather than public by mistake. */
export function audienceFrom(stored: {
  restricted: boolean
  audience: Pick<Stored['audience'][number], 'groupId' | 'roleId' | 'memberId'>[]
}): Audience {
  if (!stored.restricted && stored.audience.length === 0) return FOR_EVERYONE
  return {
    restricted: true,
    groups: stored.audience.flatMap(row => row.groupId ?? []),
    roles: stored.audience.flatMap(row => row.roleId ?? []),
    members: stored.audience.flatMap(row => row.memberId ?? []),
  }
}

function stored(db: TransactionClient, holder: AudienceHolder, congregationId: number): Promise<Stored | null> {
  if ('eventId' in holder) {
    return db.event.findFirst({ where: { id: holder.eventId, congregationId }, select: ROWS })
  }
  if ('recurrenceRuleId' in holder) {
    return db.recurrenceRule.findFirst({ where: { id: holder.recurrenceRuleId, congregationId }, select: ROWS })
  }
  return db.eventTemplate.findFirst({ where: { id: holder.eventKindId, congregationId }, select: ROWS })
}

/** Who one is for; null for one that is not the congregation's. */
export async function audienceOf(
  db: TransactionClient,
  holder: AudienceHolder,
  congregationId: number,
): Promise<Audience | null> {
  const held = await stored(db, holder, congregationId)
  return held == null ? null : audienceFrom(held)
}

/** The audiences of several events, by event id. */
export async function audiencesOfEvents(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Map<number, Audience>> {
  if (eventIds.length === 0) return new Map()
  const events = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId },
    select: { id: true, ...ROWS },
  })
  return new Map(events.map(event => [event.id, audienceFrom(event)]))
}

/**
 * Why an audience asked in place of `current` is refused, or null. Going back to everyone, or staying as it is, never is.
 * One of a kind counted « Semaine » or « Week-end » is; so are naming nobody, and a group, a role or a person who is
 * not the congregation's, or who has left, unless it names them already. `held`: an audience the event takes as another
 * holds it (its repetition's, « revenir à … »), accepted as it is but on a kind counted.
 */
export async function audienceRefusal(
  db: TransactionClient,
  asked: Audience,
  current: Audience,
  attendanceKind: string | null | undefined,
  congregationId: number,
  held?: Audience,
): Promise<AudienceRefusal | null> {
  if (!asked.restricted || sameAudience(asked, current)) return null
  if (countsInAverages(parseAttendanceKind(attendanceKind ?? ''))) return 'counted'
  if (held != null && sameAudience(asked, held)) return null
  if (namesNobody(asked)) return 'empty'
  const added = (list: 'groups' | 'roles' | 'members') => {
    const held = new Set(current[list])
    return [...new Set(asked[list])].filter(id => !held.has(id))
  }
  const [groups, roles, members] = [added('groups'), added('roles'), added('members')]
  // One query at a time: the transaction client runs one query at a time.
  const knownGroups = await db.publisherGroup.count({ where: { id: { in: groups }, congregationId } })
  const knownRoles = await db.role.count({ where: { id: { in: roles }, congregationId } })
  const knownMembers = await db.member.count({
    where: { id: { in: members }, congregationId, leftAt: null, anonymizedAt: null },
  })
  const known = knownGroups === groups.length && knownRoles === roles.length && knownMembers === members.length
  return known ? null : 'unknown'
}

type Row = { groupId: number | null; roleId: number | null; memberId: number | null }

const rowsOf = (audience: Audience): Row[] => {
  const row = { groupId: null, roleId: null, memberId: null }
  if (!audience.restricted) return []
  return [
    ...[...new Set(audience.groups)].map(groupId => ({ ...row, groupId })),
    ...[...new Set(audience.roles)].map(roleId => ({ ...row, roleId })),
    ...[...new Set(audience.members)].map(memberId => ({ ...row, memberId })),
  ]
}

const keyOf = (row: Row) => `${row.groupId}:${row.roleId}:${row.memberId}`

/** Writes an audience already checked: only the rows that change, so an event's are never written for nothing. */
export async function writeAudience(
  db: TransactionClient,
  holder: AudienceHolder,
  audience: Audience,
  congregationId: number,
): Promise<void> {
  const held = await stored(db, holder, congregationId)
  if (held == null) return
  const wanted = new Map(rowsOf(audience).map(row => [keyOf(row), row]))
  const gone = held.audience.filter(row => !wanted.has(keyOf(row))).map(row => row.id)
  for (const row of held.audience) wanted.delete(keyOf(row))
  // The mark first when it restricts, last when it opens: never open with a row still to write.
  if (audience.restricted && !held.restricted) await mark(db, holder, true, congregationId)
  if (gone.length > 0) await db.eventAudience.deleteMany({ where: { id: { in: gone }, congregationId } })
  if (wanted.size > 0) {
    await db.eventAudience.createMany({
      data: [...wanted.values()].map(row => ({ ...holder, ...row, congregationId })),
    })
  }
  if (!audience.restricted && held.restricted) await mark(db, holder, false, congregationId)
}

async function mark(db: TransactionClient, holder: AudienceHolder, restricted: boolean, congregationId: number) {
  const data = { restricted }
  if ('eventId' in holder) await db.event.updateMany({ where: { id: holder.eventId, congregationId }, data })
  else if ('recurrenceRuleId' in holder) {
    await db.recurrenceRule.updateMany({ where: { id: holder.recurrenceRuleId, congregationId }, data })
  } else await db.eventTemplate.updateMany({ where: { id: holder.eventKindId, congregationId }, data })
}

export type SetAudienceResult = { changed: boolean } | { refused: AudienceRefusal } | null

/**
 * Sets who one event is for. Its kind's row is locked first, so counting the kind at the same moment sees it. Null for an
 * event that is not the congregation's; one that stays as it is writes nothing.
 */
export async function setEventAudience(
  db: TransactionClient,
  eventId: number,
  audience: Audience,
  { congregationId, actorId, held }: AudienceWriteContext & { held?: Audience },
): Promise<SetAudienceResult> {
  const where = { id: eventId, congregationId }
  const found = await db.event.findFirst({ where, select: { templateId: true } })
  if (found == null) return null
  if (found.templateId != null) await lockTemplates(db, [found.templateId], congregationId)
  const event = await db.event.findFirst({ where, select: { ...ROWS, template: { select: { attendanceKind: true } } } })
  if (event == null) return null
  const current = audienceFrom(event)
  const refused = await audienceRefusal(db, audience, current, event.template?.attendanceKind, congregationId, held)
  if (refused != null) return { refused }
  if (sameAudience(audience, current)) return { changed: false }
  await writeAudience(db, { eventId }, audience, congregationId)
  audit({
    action: AuditAction.EventUpdated,
    congregationId,
    actorId,
    entityType: 'Event',
    entityId: eventId,
    metadata: { fields: ['audience'] },
  })
  return { changed: true }
}

/** Sets a kind's default: what its new events and repetitions start with. Those it already has keep theirs. */
export async function setKindAudience(
  db: TransactionClient,
  kindId: number,
  audience: Audience,
  { congregationId, actorId }: AudienceWriteContext,
): Promise<SetAudienceResult> {
  await lockTemplates(db, [kindId], congregationId)
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId },
    select: { ...ROWS, attendanceKind: true },
  })
  if (kind == null) return null
  const current = audienceFrom(kind)
  const refused = await audienceRefusal(db, audience, current, kind.attendanceKind, congregationId)
  if (refused != null) return { refused }
  if (sameAudience(audience, current)) return { changed: false }
  await writeAudience(db, { eventKindId: kindId }, audience, congregationId)
  audit({
    action: AuditAction.TemplateUpdated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: kindId,
    metadata: { fields: ['audience'] },
  })
  return { changed: true }
}

/**
 * Whether something of a kind is private: its default, a repetition in force or to come, an event to come, or one gone by
 * with counts. Counting the kind for the averages is refused then.
 */
export async function kindHasPrivate(
  db: TransactionClient,
  kindId: number,
  { congregationId, now, timeZone }: { congregationId: number; now: Date; timeZone: string },
): Promise<boolean> {
  const isPrivate = { OR: [{ restricted: true }, { audience: { some: {} } }] }
  const today = dayOf(now, timeZone)
  // One query at a time: the transaction client runs one query at a time.
  const kinds = await db.eventTemplate.count({ where: { id: kindId, congregationId, ...isPrivate } })
  const rules = await db.recurrenceRule.count({
    where: {
      eventKindId: kindId,
      congregationId,
      AND: [isPrivate, { OR: [{ validUntil: null }, { validUntil: { gte: today } }] }],
    },
  })
  const events = await db.event.count({
    where: {
      templateId: kindId,
      congregationId,
      AND: [isPrivate, { OR: [{ endDate: { gte: now } }, { attendance: { isNot: null } }] }],
    },
  })
  return kinds + rules + events > 0
}

/** Gives events the audience of what made them, as the system: they stay untouched. */
export async function giveAudience(
  db: TransactionClient,
  eventIds: readonly number[],
  audience: Audience,
  congregationId: number,
): Promise<void> {
  const rows = rowsOf(audience)
  if (eventIds.length === 0 || !audience.restricted) return
  await asSystemContent(db, async () => {
    await db.event.updateMany({
      where: { id: { in: [...eventIds] }, congregationId, restricted: false },
      data: { restricted: true },
    })
    await db.eventAudience.createMany({
      data: eventIds.flatMap(eventId => rows.map(row => ({ eventId, ...row, congregationId }))),
      skipDuplicates: true,
    })
  })
}

/** The audience of one onto another just created from it. */
export async function copyAudience(
  db: TransactionClient,
  from: AudienceHolder,
  to: AudienceHolder,
  congregationId: number,
): Promise<void> {
  const audience = await audienceOf(db, from, congregationId)
  if (audience != null) await writeAudience(db, to, audience, congregationId)
}

/**
 * Who an event, or a repetition, being created is for: what its form gives, checked, else its kind's default. A default
 * whose groups, roles and people are all gone stays private. A kind counted for the averages has none.
 */
export async function newAudience(
  db: TransactionClient,
  asked: Audience | undefined,
  kind: { id: number; attendanceKind: string | null | undefined },
  congregationId: number,
): Promise<{ audience: Audience } | { refused: AudienceRefusal }> {
  const byDefault = (await audienceOf(db, { eventKindId: kind.id }, congregationId)) ?? FOR_EVERYONE
  if (asked == null) return { audience: byDefault }
  const refused = await audienceRefusal(db, asked, byDefault, kind.attendanceKind, congregationId)
  return refused == null ? { audience: asked } : { refused }
}

const REFUSAL_MESSAGES: Record<AudienceRefusal, () => string> = {
  counted: () => m.audience_refused_counted(),
  empty: () => m.audience_refused_empty(),
  unknown: () => m.audience_refused_unknown(),
}

/** What a form says of an audience refused. */
export const audienceRefusalMessage = (refused: AudienceRefusal): string => REFUSAL_MESSAGES[refused]()

/**
 * Gives the events following a repetition's change its new audience, as the system. One an event holds of
 * its own stays: only an audience still the repetition's old one is replaced.
 */
export async function followAudience(
  db: TransactionClient,
  eventIds: readonly number[],
  { before, after }: { before: Audience; after: Audience },
  congregationId: number,
): Promise<void> {
  if (sameAudience(before, after)) return
  const held = await audiencesOfEvents(db, eventIds, congregationId)
  await asSystemContent(db, async () => {
    for (const [eventId, audience] of held) {
      if (sameAudience(audience, before)) await writeAudience(db, { eventId }, after, congregationId)
    }
  })
}
