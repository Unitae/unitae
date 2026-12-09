import type { TransactionClient } from '~/shared/infra/db.server'

// Reads of the people of a congregation, for the pages that pick or show one of them. Reads only.

/** The members who have not left, by name: whole records, for the pages that match them with other rows. */
export function activeMembers(db: TransactionClient, congregationId: number) {
  return db.member.findMany({
    where: { congregationId, leftAt: null },
    orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }],
  })
}

/** The members who have not left, by name: their ids and names only, for the pages that name them. */
export function activeMemberNames(db: TransactionClient, congregationId: number) {
  return db.member.findMany({
    where: { congregationId, leftAt: null },
    orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }],
    select: { id: true, firstname: true, lastname: true },
  })
}

/** A member of the congregation with their publisher group and pioneer enrolments, whoever left. */
export function memberProfile(db: TransactionClient, memberId: number, congregationId: number) {
  return db.member.findFirst({
    where: { id: memberId, congregationId },
    include: { publisherGroup: true, pioneerEnrolments: true },
  })
}
