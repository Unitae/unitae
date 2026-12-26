import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { EmergencySummary } from './GroupMemberActions'
import { type GroupMemberRow, GroupMembersTable } from './GroupMembersTable'

// The layout itself is CSS container queries, which markup cannot show. What it can pin is the
// structure those classes act on: one row per member, which columns exist, and where the names and buttons lead.

const MEMBER_ID = 8841
const SIREN_BUTTON = /<button type="button"[^>]*aria-label="[^"]*Ana LIMA/
const NAME_LINK = /<a [^>]*href="\/publishers\/8841\/view"[^>]*>Ana LIMA<\/a>/
const NAME_BUTTON = /<button type="button"[^>]*>Ana LIMA<\/button>/
const STATUS_BUTTON = /<button type="button"[^>]*><span[^>]*><svg.*?<\/svg>Rendu<\/span><\/button>/
const DOT_BUTTON = /<button type="button" aria-label="octobre 2026 : Rendu"/
const HEADINGS = /<th /g
const CELLS = /<td /g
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
    expect(render([member()])).not.toMatch(SIREN_BUTTON)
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
    expect(html).not.toMatch(NAME_BUTTON)
    expect(html).toContain('>Ana LIMA</span>')
  })

  it('opens a filed report only for a viewer who may correct it', () => {
    const overseer = render([member()], { canViewPublishers: false, canCorrectReports: true })
    expect(overseer).toMatch(NAME_BUTTON)
    expect(overseer).toMatch(STATUS_BUTTON)
    expect(overseer).toMatch(DOT_BUTTON)

    const recorder = render([member()])
    expect(recorder).toContain('Rendu')
    expect(recorder).not.toMatch(STATUS_BUTTON)
    expect(recorder).not.toMatch(DOT_BUTTON)
  })

  it('says what may prompt a visit in labels, and never the last visit, which has its column', () => {
    const html = render([
      member({
        signals: [
          { kind: 'inactive', since: { month: 6, year: 2026 } },
          { kind: 'new-arrival' },
          { kind: 'baptism-anniversary' },
          { kind: 'last-visit', on: { month: 8, year: 2026 } },
        ],
      }),
    ])

    expect(html).toContain('Inactif depuis juil. 2026')
    expect(html).toContain('Nouveau dans l’assemblée')
    expect(html).toContain('1 an de baptême')
    expect(html).not.toContain('sept. 2026')
  })

  it.each([
    [true, true, 5],
    [true, false, 4],
    [false, true, 3],
    [false, false, 2],
  ])('gives each heading its cell (reports: %s, visits: %s)', (canManageActivity, showVisits, columns) => {
    const html = render([member({ reports: canManageActivity ? member().reports : [] })], {
      canManageActivity,
      showVisits,
    })

    expect(html.match(HEADINGS)).toHaveLength(columns)
    expect(html.match(CELLS)).toHaveLength(columns)
    expect(html.includes('6 derniers mois')).toBe(canManageActivity)
    expect(html).toMatch(NAME_LINK)
  })
})

describe('EmergencySummary', () => {
  const summary = (members: GroupMemberRow[]) => renderToStaticMarkup(createElement(EmergencySummary, { members }))

  it('counts the members whose emergency information is incomplete', () => {
    const missing = member({ emergencyGaps: ['card', 'contact'] })

    expect(summary([missing, member({ id: 2 })])).toContain('1 fiche d’urgence incomplète')
    expect(summary([missing, member({ id: 2, emergencyGaps: ['card'] })])).toContain('2 fiches d’urgence incomplètes')
  })

  it('says nothing when none is', () => {
    expect(summary([member()])).toBe('')
  })
})
