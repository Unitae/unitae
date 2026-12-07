import type { TransactionClient } from '~/shared/infra/db.server'
import { PublisherType } from '~/shared/types/publisher-type'
import { zonedNow } from '~/shared/utils/zoned-now'

// Section order on the board: auxiliaries (permanent + one-month) first, then the standing types.
const PIONEER_TYPE_RANK: Record<string, number> = {
  [PublisherType.PionnierAuxiliaires]: 0,
  [PublisherType.PionnierPermanant]: 1,
  [PublisherType.PionnierSpecial]: 2,
  [PublisherType.Missionnaire]: 3,
}

// The board shows who is a pioneer *right now*. That is the set of enrolment stints covering the
// current calendar month — start on or before it, and either ongoing (no end) or ending on or after
// it (endpoint-inclusive). This is the SQL translation of the canonical `coversMonth` predicate in
// the publishers pioneer-enrolment model. This is the only correct
// source: it captures one-month auxiliaries (whose Member.type stays Normal) and, by construction,
// excludes future stints (start next month) and past ones (ended before this month). Pairs with a
// `member: { leftAt/inactiveAt/anonymizedAt: null }` filter at every call site. `now` is the
// congregation's wall clock (`zonedNow`): only its local fields are read.
function currentEnrolmentWhere(now: Date) {
  const month = now.getMonth()
  const year = now.getFullYear()
  return {
    AND: [
      { OR: [{ startYear: { lt: year } }, { startYear: year, startMonth: { lte: month } }] },
      { OR: [{ endMonth: null }, { endYear: { gt: year } }, { endYear: year, endMonth: { gte: month } }] },
    ],
  }
}

// A stint covers the current month, and its member is an active publisher (not left/inactive/scrubbed).
// The month is the congregation's, not the server's: at the turn of a month the list must agree
// with the month the auxiliaries' heading names, which the sheet reads in the same time zone.
export async function currentPioneerWhere(db: TransactionClient, congregationId: number) {
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  return {
    congregationId,
    ...currentEnrolmentWhere(zonedNow(timezone)),
    member: { leftAt: null, inactiveAt: null, anonymizedAt: null },
  }
}

export const userSelect = { id: true, firstname: true, lastname: true, anonymizedAt: true } as const

export function fetchPublisherGroups(db: TransactionClient, congregationId: number) {
  return db.publisherGroup.findMany({
    where: { congregationId },
    include: {
      responsible: { select: userSelect },
      deputy: { select: userSelect },
      members: {
        where: { leftAt: null, isPublisher: true, inactiveAt: null },
        select: userSelect,
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }],
      },
    },
    orderBy: { name: 'asc' },
  })
}

export async function fetchPioneers(db: TransactionClient, congregationId: number) {
  // The stint's type is authoritative (a one-month auxiliary reads PionnierAuxiliaires here even
  // though Member.type is Normal). Ordering can't be done in SQL because section order follows the
  // custom PIONEER_TYPE_RANK (not the enum's own order), so we sort in JS by rank then name.
  const rows = await db.pioneerEnrolment.findMany({
    where: await currentPioneerWhere(db, congregationId),
    select: { type: true, member: { select: userSelect } },
  })
  return rows
    .map(row => ({ ...row.member, type: row.type }))
    .sort((a, b) => {
      const rank = (PIONEER_TYPE_RANK[a.type] ?? 99) - (PIONEER_TYPE_RANK[b.type] ?? 99)
      if (rank !== 0) return rank
      const last = (a.lastname ?? '').localeCompare(b.lastname ?? '')
      return last !== 0 ? last : (a.firstname ?? '').localeCompare(b.firstname ?? '')
    })
}
