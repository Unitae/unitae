import { serviceYearMonths } from '~/features/publishers/model/pioneer-pace'
import * as m from '~/i18n/paraglide/messages'
import { PublisherType } from '~/shared/types/publisher-type'

// One S-21 row. `studies` and `remarks` are null only for a month with no report filed: a filed
// report always carries a number and a string, and the sheet prints a filed 0 while leaving an
// unfiled month blank. `remarks` is what the Remarks column prints: the credit of hours first, then
// the report's notes.
export interface ServiceYearActivityRow {
  year: number
  month: number
  hours: number | null
  isPublisher: boolean
  studies: number | null
  type: PublisherType
  remarks: string | null
}

type Report = Pick<ServiceYearActivityRow, 'year' | 'month' | 'hours' | 'isPublisher' | 'studies' | 'type'> & {
  notes: string
  creditHours: number | null
}

const EMPTY_ROW = {
  hours: null,
  isPublisher: false,
  studies: null,
  type: PublisherType.Normal,
  remarks: null,
} as const

// The twelve S-21 rows of a service year, September first. The year is the caller's: it must
// never be inferred from the reports, or a publisher whose first report falls in January–August
// (the second calendar year of the service year) prints on the wrong sheet. Reports outside the
// year are ignored. One report per month is assumed; with duplicates the first one wins.
export function buildServiceYearActivityRows(reports: Report[], serviceYear: number): ServiceYearActivityRow[] {
  return serviceYearMonths(serviceYear).map(({ month, year }) => {
    const report = reports.find(candidate => candidate.month === month && candidate.year === year)
    if (report == null) return { year, month, ...EMPTY_ROW }
    const { hours, isPublisher, studies, type } = report
    return { year, month, hours, isPublisher, studies, type, remarks: remarksOf(report) }
  })
}

// The hours stay the field service reported; a granted credit is written at the head of the remarks,
// as the secretary would note it on the paper card.
function remarksOf({ creditHours, notes }: Report): string {
  const credit = creditHours != null && creditHours > 0 ? m.activity_pdf_credit({ hours: creditHours }) : null
  return [credit, notes.trim()].filter(Boolean).join('\n')
}
