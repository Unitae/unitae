import type JsZip from 'jszip'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

// Who a restored event, repetition or kind is for (archive 2.36; spec D35, D62). Nothing private comes back public (user,
// 2026-12-03): a line restricts what it names whatever it lists, and whoever did not come back is left out of it alone.

const logger = createLogger('import-audiences')

const FILE = 'event-audiences'

const HOLDERS = [
  { key: 'eventId', file: 'events' },
  { key: 'recurrenceRuleId', file: 'recurrence-rules' },
  { key: 'eventKindId', file: 'programme-templates' },
] as const

const AUDIENCES = [
  { list: 'groups', column: 'groupId', file: 'publisher-groups' },
  { list: 'roles', column: 'roleId', file: 'roles' },
  { list: 'members', column: 'memberId', file: 'members' },
] as const

type HolderKey = (typeof HOLDERS)[number]['key']
type ArchivedLine = Record<string, unknown>
type Audience = Partial<Record<(typeof AUDIENCES)[number]['column'], number>>

/**
 * Each restored event's, repetition's and kind's audience, re-pointed through the restored groups, roles and members. Run
 * once they are all in, in the restore's transaction. A group, a role or a person that did not come back, or is no id, is
 * left out, named in one log line; a line naming nothing restored is left out with them. A kind the archive speaks of
 * takes the archive's default, none included. One counted midweek or weekend takes none: it is for the whole
 * congregation, and the database refuses it (EventTemplate_restricted_check); its events keep theirs. An older archive has
 * no file and leaves an existing kind's default as it is.
 */
export async function importAudiences(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  await db.eventAudience.deleteMany({ where: { congregationId, eventKind: { restricted: false } } })
  if (zip.file(`data/${FILE}.ndjson`) == null) return
  await clearRestoredKinds(zip, db, idMap, congregationId)

  const counted = await countedKinds(db, congregationId)
  const leftOut: ArchivedLine[] = []
  const refused: number[] = []
  for (const line of await readNdjsonFile<ArchivedLine>(zip, FILE)) {
    const holder = holderOf(line, idMap)
    if (holder == null) {
      leftOut.push(line)
      continue
    }
    if (holder.key === 'eventKindId' && counted.has(holder.id)) {
      refused.push(holder.id)
      continue
    }
    const { audience, missing } = audienceOf(line, idMap)
    if (missing) leftOut.push(line)
    await restrict(db, holder, congregationId)
    await db.eventAudience.createMany({
      data: audience.map(each => ({ [holder.key]: holder.id, ...each, congregationId })),
      skipDuplicates: true,
    })
  }

  if (leftOut.length > 0) {
    logger.warn(
      `Left out of ${leftOut.length} audience(s) what did not come back, whatever they restrict staying private`,
      { congregationId, lines: leftOut },
    )
  }
  if (refused.length > 0) {
    logger.warn(`Restored ${refused.length} counted kind(s) for everyone`, { congregationId, kindIds: refused })
  }
}

/** The one event, repetition or kind a line names, as restored; null when it names none of them, several, or one gone. */
function holderOf(line: ArchivedLine, idMap: EntityIdMap): { key: HolderKey; id: number } | null {
  const named = HOLDERS.filter(({ key }) => line[key] != null)
  if (named.length !== 1) return null
  const [{ key, file }] = named
  const archived = line[key]
  const id = typeof archived === 'number' ? idMap.getOptional(file, archived) : null
  return id == null ? null : { key, id }
}

/** Those of a line's lists that came back, and whether some did not. */
function audienceOf(line: ArchivedLine, idMap: EntityIdMap) {
  const audience: Audience[] = []
  let missing = false
  for (const { list, column, file } of AUDIENCES) {
    const archived = line[list]
    if (!Array.isArray(archived)) {
      missing = true
      continue
    }
    for (const each of archived) {
      const id = typeof each === 'number' ? idMap.getOptional(file, each) : null
      if (id == null) missing = true
      else audience.push({ [column]: id })
    }
  }
  return { audience, missing }
}

async function restrict(db: TransactionClient, holder: { key: HolderKey; id: number }, congregationId: number) {
  const args = { where: { id: holder.id, congregationId }, data: { restricted: true } }
  if (holder.key === 'eventId') await db.event.updateMany(args)
  else if (holder.key === 'recurrenceRuleId') await db.recurrenceRule.updateMany(args)
  else await db.eventTemplate.updateMany(args)
}

/** Every kind the archive carries loses the default it had here: the archive's, if any, replaces it. */
async function clearRestoredKinds(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  const records = await readNdjsonFile<{ id: number }>(zip, 'programme-templates')
  const ids = records.flatMap(record => idMap.getOptional('programme-templates', record.id) ?? [])
  await db.eventTemplate.updateMany({ where: { congregationId, id: { in: ids } }, data: { restricted: false } })
  await db.eventAudience.deleteMany({ where: { congregationId, eventKindId: { in: ids } } })
}

async function countedKinds(db: TransactionClient, congregationId: number): Promise<Set<number>> {
  const kinds = await db.eventTemplate.findMany({
    where: { congregationId, attendanceKind: { in: ['midweek', 'weekend'] } },
    select: { id: true },
  })
  return new Set(kinds.map(kind => kind.id))
}
