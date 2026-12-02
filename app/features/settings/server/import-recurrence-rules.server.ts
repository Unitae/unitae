import type JsZip from 'jszip'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { isCalendarDay } from '~/shared/utils/calendar-day'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-recurrence-rules')

/** A repetition as a 2.34 archive writes it; values the database checks are read as unknown until checked. */
interface ArchivedRule {
  id: number
  eventKindId: number
  weekDay: unknown
  startTime: unknown
  endTime: unknown
  name?: unknown
  fieldValues?: unknown
  assignees?: unknown
  validFrom: unknown
  validUntil?: unknown
}

/** What an event of a 2.34 archive says about its repetition and its schedules; an older archive's says none of it. */
interface ArchivedOccurrence {
  id: number
  recurrenceRuleId?: number | null
  occurrenceDay?: unknown
  changedOnce?: unknown
  schedulesGivenAt?: unknown
}

type RuleFault = 'kind' | 'weekday' | 'hours' | 'validity'

interface RuleData {
  eventKindId: number
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
  validFrom: string
  validUntil: string | null
}

/**
 * A restore's repetitions (archive 2.34; spec D55): each comes back under its restored kind as the archive has it, ended
 * ones included, then each restored event keeps its occurrence, whether it was changed on its own (D21), and when it got
 * its kind's schedules (D71). Run right after importEvents, in the same transaction, so the job's first run after the
 * restore reads them.
 *
 * When the archive brings repetitions, the congregation's (those seeding gave) go first, here as well as in importEvents,
 * which clears them only beside events: a kind holding a seeded repetition and the archive's would hold two in force,
 * and the job would create events for both. An archive bringing none leaves them as importEvents left them.
 *
 * A row the database would refuse would undo the whole restore, so it is checked first and left out, named in one log
 * line: a repetition whose kind did not come back, with a weekday other than 0 to 6, hours that are not text, or days
 * that are not real days in order; an event link whose repetition did not come back, whose day is not a real day, or
 * that names an occurrence another event already holds. Values and assignees, whose shape the « Répétitions » form sets
 * (7d-2), come back empty, those dropped named. No mark comes back, as for the kinds: the job starts again from the
 * restored events. An older archive carries none of it, and importMeetings' last step gives each recurring kind its
 * repetition from its first restored event.
 */
export async function importRecurrenceRules(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const rules = await readNdjsonFile<ArchivedRule>(zip, 'recurrence-rules')
  if (rules.length > 0) await db.recurrenceRule.deleteMany({ where: { congregationId } })

  const faults: Record<RuleFault, number[]> = { kind: [], weekday: [], hours: [], validity: [] }
  const withoutValues: number[] = []
  for (const rule of rules) {
    const data = readRule(rule, idMap.getOptional('programme-templates', rule.eventKindId))
    if (typeof data === 'string') {
      faults[data].push(rule.id)
      continue
    }
    if (carriesSome(rule.fieldValues) || carriesSome(rule.assignees)) withoutValues.push(rule.id)
    const created = await db.recurrenceRule.create({ data: { ...data, congregationId } })
    idMap.set('recurrence-rules', rule.id, created.id)
  }
  const leftOut = Object.values(faults).flat().length
  if (leftOut > 0) {
    logger.warn(`Left out ${leftOut} repetition(s) the restore could not keep`, { congregationId, ruleIds: faults })
  }
  if (withoutValues.length > 0) {
    logger.warn(
      `Restored ${withoutValues.length} repetition(s) without their values and assignees, which this version cannot read yet`,
      { congregationId, ruleIds: withoutValues },
    )
  }

  await restoreOccurrences(zip, db, idMap, congregationId)
}

/** Each restored event's link to its occurrence and when it got its kind's schedules, as the archive has them. */
async function restoreOccurrences(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  const unlinked: number[] = []
  const held = new Set<string>()
  for (const record of await readNdjsonFile<ArchivedOccurrence>(zip, 'events')) {
    // A day-off of an older archive, restored as its absence only, has none.
    const eventId = idMap.getOptional('events', record.id)
    if (eventId == null) continue
    const link = linkOf(record, idMap, held)
    if (link == null && record.recurrenceRuleId != null) unlinked.push(record.id)
    const schedulesGivenAt = instantOf(record.schedulesGivenAt)
    // A restored event starts unlinked, unchanged, without schedules given: nothing to write.
    if (link == null && schedulesGivenAt == null) continue
    await db.event.update({
      where: { id_congregationId: { id: eventId, congregationId } },
      data: {
        recurrenceRuleId: link?.ruleId ?? null,
        occurrenceDay: link?.day ?? null,
        changedOnce: link?.changedOnce ?? false,
        schedulesGivenAt,
      },
    })
  }
  if (unlinked.length > 0) {
    logger.warn(`Restored ${unlinked.length} event(s) unlinked from their repetition`, {
      congregationId,
      eventIds: unlinked,
    })
  }
}

/** A repetition's row as the database takes it, or why it would refuse it. */
function readRule(rule: ArchivedRule, eventKindId: number | null): RuleData | RuleFault {
  if (eventKindId == null) return 'kind'
  const { weekDay, startTime, endTime } = rule
  if (typeof weekDay !== 'number' || !Number.isInteger(weekDay) || weekDay < 0 || weekDay > 6) return 'weekday'
  if (typeof startTime !== 'string' || typeof endTime !== 'string') return 'hours'
  const validFrom = dayOf(rule.validFrom)
  const validUntil = rule.validUntil == null ? null : dayOf(rule.validUntil)
  if (validFrom == null || (rule.validUntil != null && (validUntil == null || validUntil < validFrom)))
    return 'validity'
  const name = typeof rule.name === 'string' ? rule.name.trim() : ''
  return { eventKindId, weekDay, startTime, endTime, name: name === '' ? null : name, validFrom, validUntil }
}

/** The occurrence an event stands for, when its repetition came back and no other event holds that occurrence. */
function linkOf(record: ArchivedOccurrence, idMap: EntityIdMap, held: Set<string>) {
  const ruleId = idMap.getOptional('recurrence-rules', record.recurrenceRuleId)
  const day = dayOf(record.occurrenceDay)
  if (ruleId == null || day == null) return null
  const key = `${ruleId}:${day}`
  if (held.has(key)) return null
  held.add(key)
  return { ruleId, day, changedOnce: record.changedOnce === true }
}

/** A real local day `YYYY-MM-DD`, or null. */
function dayOf(value: unknown): string | null {
  return typeof value === 'string' && isCalendarDay(value) ? value : null
}

/** An instant the archive wrote, or null when it wrote none it can read. */
function instantOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? null : instant
}

/** Whether an archived value holds anything: a non-empty object, or any other value than none. */
function carriesSome(value: unknown): boolean {
  if (value == null) return false
  return typeof value !== 'object' || Object.keys(value).length > 0
}
