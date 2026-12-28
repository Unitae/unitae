import { loanStatus } from '~/features/territories/model/loan-status'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayStartIn } from '~/shared/utils/date.server'

// `memberId` — Attribution.publisherId is a Member FK, never pass a UserAccount id.
// Paused attributions are hidden by default — the territory left the
// publisher's working list for the campaign; `includePaused` reveals them
// (with `pausedAt` set) so the list can explain why.
export async function getUserTerritoriesWithDetails(
  db: TransactionClient,
  memberId: number,
  options: { timeZone: string; includePaused?: boolean; now?: Date },
) {
  const attributions = await db.attribution.findMany({
    where: {
      publisherId: memberId,
      endDate: null,
      ...(options.includePaused ? {} : { pausedAt: null }),
    },
    select: {
      id: true,
      startDate: true,
      lateDate: true,
      type: true,
      pausedAt: true,
      campaign: { select: { name: true } },
      territory: {
        select: {
          id: true,
          number: true,
          type: true,
          entrances: {
            select: {
              id: true,
              homes: true,
              phones: true,
              kind: true,
              shopKind: true,
              // The first one's street names the territory in the holder's list; those surveyed are counted.
              buildings: { where: { active: true }, select: { id: true, street: true, prospectionDate: true } },
            },
          },
        },
      },
    },
    orderBy: { lateDate: 'asc' },
  })

  // The days were entered at the server's midnight: handed out as the start of those days in the congregation's zone.
  return attributions.map(a => {
    const lateDate = dayStartIn(a.lateDate, options.timeZone)
    return {
      ...a,
      startDate: dayStartIn(a.startDate, options.timeZone),
      lateDate,
      status: loanStatus(lateDate, options.now ?? new Date(), options.timeZone),
    }
  })
}

export async function getUserTerritoryDetail(db: TransactionClient, memberId: number, territoryId: number) {
  const attribution = await db.attribution.findFirst({
    where: {
      publisherId: memberId,
      endDate: null,
      territoryId,
    },
    select: {
      id: true,
      startDate: true,
      lateDate: true,
      type: true,
      pausedAt: true,
      campaign: { select: { name: true } },
      // What the holder may read: the notes on the territory and on its buildings stay with the managers.
      territory: {
        select: {
          id: true,
          number: true,
          type: true,
          zone: true,
          entrances: {
            select: {
              id: true,
              homes: true,
              phones: true,
              access: true,
              isOpenEarly: true,
              isMailboxOpen: true,
              notes: true,
              shopKind: true,
              accesses: { orderBy: { position: 'asc' }, select: { type: true } },
              buildings: {
                where: { active: true },
                select: {
                  id: true,
                  number: true,
                  street: true,
                  zip: true,
                  latitude: true,
                  longitude: true,
                  prospectionDate: true,
                },
              },
            },
          },
        },
      },
    },
  })

  return attribution
}
