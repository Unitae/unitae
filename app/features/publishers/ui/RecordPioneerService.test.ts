import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { EnrolmentOptions, RecordEnrolment } from '~/features/publishers/model/publisher-record.type'
import * as m from '~/i18n/paraglide/messages'
import { periodLabel, serviceLabel } from './enrolment-labels'
import { RecordPioneerService } from './RecordPioneerService'

const ENROLMENT: RecordEnrolment = {
  id: 31,
  mode: 'permanent',
  startMonth: 8,
  startYear: 2024,
  endMonth: null,
  endYear: null,
  monthlyGoal: null,
  current: true,
}
const OPTIONS: EnrolmentOptions = {
  months: [],
  years: [],
  rates: { 'monthly-aux': 0, 'permanent-aux': 0, permanent: 0, special: 0, missionary: 0 },
  auxiliaryRates: { byServiceYear: {}, standard: 0 },
  hidePermanentAuxiliary: true,
}

function render(rights: { canManage: boolean; canEnrol: boolean }) {
  const element = createElement(RecordPioneerService, {
    publisherId: 7,
    name: 'Ana LIMA',
    activity: null,
    serviceYear: 2026,
    enrolments: [ENROLMENT],
    options: OPTIONS,
    editing: null,
    onEdit: () => {},
    ...rights,
  })
  return renderToStaticMarkup(createElement(RouterProvider, { router: createMemoryRouter([{ path: '/', element }]) }))
}

const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(match => match[1])

describe('the enrolments of a pioneer’s record', () => {
  it('offers a manager to correct one, and to stop the ongoing one', () => {
    expect(buttons(render({ canManage: true, canEnrol: true }))).toEqual([
      m.publishers_record_enrolment_correct(),
      m.publishers_record_enrolment_stop(),
    ])
  })

  // A correction would be refused: only a baptized publisher serves as a pioneer. Deleting was reached through it.
  it('offers to delete in its place on a record without a baptism date', () => {
    const html = render({ canManage: true, canEnrol: false })

    expect(buttons(html)).toEqual([m.common_delete(), m.publishers_record_enrolment_stop()])
    const label = { service: serviceLabel(ENROLMENT.mode), period: periodLabel(ENROLMENT) }
    expect(html).toContain(`aria-label="${m.publishers_record_enrolment_delete_aria(label)}"`)
  })

  it('offers nothing to whoever does not manage enrolments', () => {
    expect(buttons(render({ canManage: false, canEnrol: false }))).toEqual([])
  })
})
