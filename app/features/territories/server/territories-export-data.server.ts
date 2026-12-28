import { RECENT_ATTRIBUTIONS_LIMIT } from '~/shared/constants/pagination'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getBeginingDateOfTheocraticYear, getEndDateOfTheocraticYear } from './theocratic-year.server'

export async function getTerritoriesExportData(db: TransactionClient, congregationId: number, theocraticYear?: number) {
  const startDate = getBeginingDateOfTheocraticYear(theocraticYear)
  const endDate = getEndDateOfTheocraticYear(theocraticYear)

  const startDatePreviousYear = new Date(startDate)
  startDatePreviousYear.setFullYear(startDatePreviousYear.getFullYear() - 1)
  const endDatePreviousYear = new Date(endDate)
  endDatePreviousYear.setFullYear(endDatePreviousYear.getFullYear() - 1)

  return await db.territory.findMany({
    where: { congregationId },
    omit: { zone: true },
    include: {
      attributions: {
        orderBy: { startDate: 'desc' },
        take: RECENT_ATTRIBUTIONS_LIMIT,
        where: {
          OR: [
            {
              startDate: {
                gte: startDate,
                lte: endDate,
              },
            },
            {
              startDate: {
                gte: startDatePreviousYear,
                lte: endDatePreviousYear,
              },
              endDate: {
                gte: startDate,
                lte: endDate,
              },
            },
            {
              startDate: {
                gte: startDatePreviousYear,
                lte: endDatePreviousYear,
              },
              endDate: null,
            },
            {
              startDate: {
                lt: startDatePreviousYear,
              },
              endDate: null,
            },
          ],
        },
        include: {
          publisher: true,
        },
      },
    },
  })
}
