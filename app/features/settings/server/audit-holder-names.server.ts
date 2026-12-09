import { AuditAction } from '~/shared/domain/audit.server'
import { type TransactionClient, unscopedDb } from '~/shared/infra/db.server'
import { formatPersonName } from '~/shared/utils/format-person-name'

/** The audit rows that name a person by id: a member or a visiting speaker given or taken off a part or a duty. */
const HOLDER_ACTIONS = new Set<string>([AuditAction.EventAssignmentAssigned, AuditAction.EventAssignmentUnassigned])

/** What a page of the audit log needs of a row to name the person it is about. */
export interface HolderLogRef {
  action: string
  metadata: string | null
}

/** The ids of the people a row names, from its metadata; nothing for a row that names nobody by id. */
function holderIdsOf(log: HolderLogRef): { memberIds: number[]; speakerIds: number[] } {
  if (!HOLDER_ACTIONS.has(log.action) || log.metadata == null) return { memberIds: [], speakerIds: [] }
  let values: unknown
  try {
    values = JSON.parse(log.metadata)
  } catch {
    return { memberIds: [], speakerIds: [] }
  }
  if (values == null || typeof values !== 'object') return { memberIds: [], speakerIds: [] }
  const { memberId, externalSpeakerId } = values as Record<string, unknown>
  return {
    memberIds: Number.isInteger(memberId) ? [memberId as number] : [],
    speakerIds: Number.isInteger(externalSpeakerId) ? [externalSpeakerId as number] : [],
  }
}

/**
 * The current names of the members and visiting speakers the rows of a page are about, keyed `member:<id>` and
 * `externalSpeaker:<id>`: one query per kind, within the congregation. A person whose record is anonymised shows
 * what the record now holds (an empty name for a speaker deleted since). A person gone altogether is left out, and
 * the row keeps its id.
 */
export async function findAuditHolderNames(
  congregationId: number,
  logs: readonly HolderLogRef[],
  db: TransactionClient = unscopedDb,
): Promise<Map<string, string>> {
  const memberIds = new Set<number>()
  const speakerIds = new Set<number>()
  for (const log of logs) {
    const ids = holderIdsOf(log)
    for (const id of ids.memberIds) memberIds.add(id)
    for (const id of ids.speakerIds) speakerIds.add(id)
  }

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
  return names
}
