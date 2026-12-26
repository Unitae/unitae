import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { EmergencySummary } from './GroupMemberActions'
import { type GroupMemberRow, GroupMembersTable } from './GroupMembersTable'

// The layout itself is CSS container queries, which markup cannot show. What it can pin is the
// structure those classes act on: which rows exist, what they span, and where the links lead.

const MEMBER_ID = 8841
const SIREN_BUTTON = /<button type="button"[^>]*aria-label="[^"]*Ana LIMA/
const NAME_LINK = /<a [^>]*href="\/publishers\/8841\/view"[^>]*>Ana LIMA<\/a>/
const NAME_BUTTON = /<button type="button"[^>]*>Ana LIMA<\/button>/
const WINDOW = [{ month: 9, year: 2026 }]

const member = (overrides: Partial<GroupMemberRow> = {}): GroupMemberRow => ({
  id: MEMBER_ID,
  firstname: 'Ana',
  lastname: 'Lima',
  email: '',
  lastPastoralVisitAt: null,
  reports: [{ month: 9, year: 2026, status: 'filed', id: 5 }],
  signals: [],
  emergencyGaps: [],
  ...overrides,
})

function render(members: GroupMemberRow[], props: Partial<Parameters<typeof GroupMembersTable>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(GroupMembersTable, {
        members,
        reportWindow: WINDOW,
        canManageActivity: true,
        canCorrectReports: false,
        canRecordVisits: false,
        canEditPublishers: false,
        canViewPublishers: true,
        showVisits: false,
        selected: null,
        onOpenReport: () => {},
        onOpenEmergency: () => {},
        onOpenVisit: () => {},
        ...props,
      }),
    ),
  )
}

// Body rows only: the header row is the first `<tr>`.
const bodyRows = (html: string) => html.split('<tbody')[1]?.split('<tr').length - 1

describe('GroupMembersTable', () => {
  it('gives every member one row, whatever there is to say about them', () => {
    const html = render(
      [
        member(),
        member({ id: 2, signals: [{ kind: 'new-arrival' }, { kind: 'last-visit', on: { month: 8, year: 2026 } }] }),
        member({ id: 3, emergencyGaps: ['contact'] }),
      ],
      { showVisits: true },
    )

    expect(bodyRows(html)).toBe(3)
    expect(html).not.toContain('colSpan')
  })

  it('gives the last visit a column, with a dash for a member without one', () => {
    const visited = member({ signals: [{ kind: 'last-visit', on: { month: 8, year: 2026 } }] })
    const html = render([visited, member({ id: 2 })], { showVisits: true })

    expect(html).toContain('Dernière visite')
    expect(html).toContain('sept. 2026')
    expect(html).toContain('—')
    expect(render([member()])).not.toContain('Dernière visite')
  })

  it('says that the month has no report, beside the button to enter it', () => {
    const html = render([member({ reports: [{ month: 9, year: 2026, status: 'not-filed', id: null }] })])

    expect(html).toContain('>Sans rapport<')
    expect(html).toContain('>Saisir<')
  })

  it('opens the emergency panel from a button naming who and what is missing, not a page of its own', () => {
    const html = render([member({ emergencyGaps: ['card', 'contact'] })])

    expect(html).not.toContain('/emergency')
    expect(html).toMatch(SIREN_BUTTON)
    expect(html).toContain('Ana LIMA')
    expect(html).toContain('carte DPA')
    expect(html).toContain('contact d’urgence')
  })

  it('shows no emergency icon when nothing is missing', () => {
    expect(render([member()])).not.toContain('/emergency')
  })

  it('leads from the name to the record for a viewer who may open it, even when a report could open', () => {
    const missing = member({ reports: [{ month: 9, year: 2026, status: 'not-filed', id: null }] })

    expect(render([missing])).toMatch(NAME_LINK)
    expect(render([missing], { canCorrectReports: true })).toMatch(NAME_LINK)
    // An overseer on his own group: the name opens the month's report instead.
    const own = render([missing], { canViewPublishers: false })
    expect(own).not.toMatch(NAME_LINK)
    expect(own).toMatch(NAME_BUTTON)
  })

  it('leaves the name unlinked for a viewer who may not open records', () => {
    const html = render([member()], { canViewPublishers: false })

    expect(html).not.toContain(`href="/publishers/${MEMBER_ID}/view"`)
    expect(html).toContain('Ana')
  })
})

describe('EmergencySummary', () => {
  const summary = (members: GroupMemberRow[]) => renderToStaticMarkup(createElement(EmergencySummary, { members }))

  it('counts the members whose emergency information is incomplete', () => {
    const missing = member({ emergencyGaps: ['card', 'contact'] })

    expect(summary([missing, member({ id: 2 })])).toContain('1 fiche d’urgence incomplète')
    expect(summary([missing, member({ id: 2, emergencyGaps: ['card'] })])).toContain('2 fiches d’urgence incomplètes')
  })

  it('says nothing when none is, or when the reader may not see them', () => {
    expect(summary([member()])).toBe('')
  })
})
