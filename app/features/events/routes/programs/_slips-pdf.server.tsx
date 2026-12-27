import { buildStudentSlip } from '~/features/events/model/student-slip'
import type { MeetingSlips } from '~/features/events/server/student-slips.server'
import { StudentSlipsDocument } from '~/features/events/ui/pdf/StudentSlipsDocument'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { renderPdfResponse } from '~/shared/infra/pdf.server'
import { dayOf } from '~/shared/utils/calendar-day'

/** The meetings' S-89 slips as one PDF of A4 sheets, named after the days it covers (`S-89_E-2026-11-03_2026-11-24`). */
export function renderSlipsPdf(
  meetings: readonly MeetingSlips[],
  congregation: { timezone: string } & Parameters<typeof isDemoCongregation>[0],
): Promise<Response> {
  const { timezone } = congregation
  const slips = meetings.flatMap(meeting =>
    meeting.slips.map(part =>
      buildStudentSlip({ event: meeting, part, parts: meeting.eventParts, timezone, locale: getLocale() }),
    ),
  )
  const days = [...new Set(meetings.map(meeting => dayOf(meeting.startDate, timezone)))]
  const span = days.length > 1 ? `${days[0]}_${days.at(-1)}` : days[0]
  return renderPdfResponse(<StudentSlipsDocument slips={slips} />, `${m.slip_pdf_filename()}-${span}.pdf`, {
    demo: isDemoCongregation(congregation),
  })
}
