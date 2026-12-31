import { AuditAction } from '~/shared/domain/audit.server'
import { type TransactionClient, unscopedDb } from '~/shared/infra/db.server'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'

/** The audit rows that name a person by id: a member or a visiting speaker given or taken off a part or a duty. */
const HOLDER_ACTIONS = new Set<string>([AuditAction.EventAssignmentAssigned, AuditAction.EventAssignmentUnassigned])

/** What a page of the audit log needs of a row to name the person it is about. */
export interface HolderLogRef {
  action: string
  metadata: string | null
}

interface HolderIds {
  memberIds: number[]
  speakerIds: number[]
  groupIds: number[]
}

const NOBODY: HolderIds = { memberIds: [], speakerIds: [], groupIds: [] }

const ids = (...values: unknown[]) => values.filter((value): value is number => Number.isInteger(value))

/** The ids of the people or groups a row names, from its metadata; nothing for a row that names none by id. */
function holderIdsOf(log: HolderLogRef): HolderIds {
  const isGroupChange = log.action === AuditAction.PublisherGroupMembershipChanged
  if (!(isGroupChange || HOLDER_ACTIONS.has(log.action)) || log.metadata == null) return NOBODY
  let values: unknown
  try {
    values = JSON.parse(log.metadata)
  } catch {
    return NOBODY
  }
  if (values == null || typeof values !== 'object') return NOBODY
  const { memberId, externalSpeakerId, from, to } = values as Record<string, unknown>
  if (isGroupChange) return { ...NOBODY, groupIds: ids(from, to) }
  return { ...NOBODY, memberIds: ids(memberId), speakerIds: ids(externalSpeakerId) }
}

/**
 * The current names of the members, visiting speakers and groups the details of a page's rows name by id, keyed
 * `member:<id>`, `externalSpeaker:<id>` and `publisherGroup:<id>`: one query per kind, within the congregation. A person whose record is anonymised shows
 * what the record now holds (an empty name for a speaker deleted since). A person or a group gone altogether is left
 * out, and the row keeps its id.
 */
export async function findAuditHolderNames(
  congregationId: number,
  logs: readonly HolderLogRef[],
  db: TransactionClient = unscopedDb,
): Promise<Map<string, string>> {
  const named = logs.map(holderIdsOf)
  const memberIds = new Set(named.flatMap(each => each.memberIds))
  const speakerIds = new Set(named.flatMap(each => each.speakerIds))
  const groupIds = new Set(named.flatMap(each => each.groupIds))

  const names = new Map<string, string>()
  if (memberIds.size > 0) {
    const members = await db.member.findMany({
      where: { id: { in: [...memberIds] }, congregationId },
      select: { id: true, firstname: true, lastname: true },
    })
    for (const member of members) names.set(`member:${member.id}`, formatPersonName(member, ''))
  }
  if (speakerIds.size > 0) {
    const speakers = await db.externalSpeaker.findMany({
      where: { id: { in: [...speakerIds] }, congregationId },
      select: { id: true, name: true },
    })
    for (const speaker of speakers) names.set(`externalSpeaker:${speaker.id}`, speaker.name)
  }
  if (groupIds.size > 0) {
    const groups = await db.publisherGroup.findMany({
      where: { id: { in: [...groupIds] }, congregationId },
      select: { id: true, name: true },
    })
    for (const group of groups) names.set(`publisherGroup:${group.id}`, formatGroupName(group.name))
  }
  return names
}
