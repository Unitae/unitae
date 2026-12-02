import { describe, expect, it } from 'vitest'

import {
  buildManagementSections,
  buildPersonalItems,
  buildTabBar,
  hasManagementSections,
  isNavItemActive,
  isNavItemCurrent,
  type NavigationPermissions,
  navGroupFor,
  navItemFor,
} from './navigation-config'

function permissions(overrides: Partial<NavigationPermissions> = {}): NavigationPermissions {
  return {
    canViewBoard: false,
    canUploadDocument: false,
    canManageBoard: false,
    canConfigureBoardSections: false,
    canOrganiseBoardDocuments: false,
    canManageDynamicBoardDocuments: false,
    canViewPublishers: false,
    canViewTerritories: false,
    canViewAttributions: false,
    canManageCampaigns: false,
    canViewProspection: false,
    canManageTerritories: false,
    canViewPrograms: false,
    canViewRepetitions: false,
    canViewAbsences: false,
    canViewActivity: false,
    canViewExternalSpeakers: false,
    canEnterAttendance: false,
    canManageExternalSpeakers: false,
    canViewRoles: false,
    canManageRoles: false,
    settingsLinks: [],
    ledGroupId: null,
    ...overrides,
  }
}

describe('buildTabBar', () => {
  it('gives a no-responsibility publisher the personal tabs without the board', () => {
    const tabs = buildTabBar(permissions())
    expect(tabs.map(t => t.id)).toEqual(['home', 'my-territories', 'my-absences'])
  })

  it('includes the board tab when the member can view the board', () => {
    const tabs = buildTabBar(permissions({ canViewBoard: true }))
    expect(tabs.map(t => t.id)).toEqual(['home', 'board', 'my-territories', 'my-absences'])
  })

  it('keeps my absences one tap away, with the profile in the header’s account menu', () => {
    const absences = buildTabBar(permissions()).find(t => t.id === 'my-absences')
    expect(absences?.to).toBe('/me/days-off')
    expect(isNavItemActive(absences!, '/me/days-off/new', true)).toBe(true)
  })

  it('keeps the same personal tabs for a full administrator', () => {
    const everything = permissions({
      canViewBoard: true,
      canManageBoard: true,
      canViewPublishers: true,
      canViewTerritories: true,
      canManageTerritories: true,
      settingsLinks: [{ key: 'general', href: '/settings/general' }],
      canViewPrograms: true,
    })
    expect(buildTabBar(everything).map(t => t.id)).toEqual(['home', 'board', 'my-territories', 'my-absences'])
  })
})

describe('buildManagementSections', () => {
  it('is empty for a no-responsibility publisher', () => {
    expect(buildManagementSections(permissions({ canViewBoard: true }))).toEqual([])
    expect(hasManagementSections(permissions({ canViewBoard: true }))).toBe(false)
  })

  it('gives anyone holding one of the board management rights « Gérer le tableau », beside the board', () => {
    for (const right of [
      'canUploadDocument',
      'canManageBoard',
      'canOrganiseBoardDocuments',
      'canConfigureBoardSections',
      'canManageDynamicBoardDocuments',
    ] as const) {
      const sections = buildManagementSections(permissions({ canViewBoard: true, [right]: true }))
      expect(
        sections.map(s => s.id),
        right,
      ).toEqual(['board'])
      expect(
        sections[0].items.map(i => i.id),
        right,
      ).toEqual(['board-view', 'board-manage'])
    }
  })

  it('leads « Gérer le tableau » to the one page that manages documents and sections', () => {
    const [board] = buildManagementSections(permissions({ canConfigureBoardSections: true }))
    expect(board.items.find(i => i.id === 'board-manage')?.to).toBe('/board/documents')
  })

  // A group overseer or deputy may open his own group without the publisher permission: the
  // sidebar is how he finds it.
  it('links a group leader without the publisher list to his own group', () => {
    const sections = buildManagementSections(permissions({ ledGroupId: 12 }))
    const items = sections.flatMap(section => section.items)

    expect(items.map(item => [item.id, item.to])).toEqual([['my-group', '/groups/12/view']])
  })

  it('shows the groups list instead to a leader who can view publishers', () => {
    const items = buildManagementSections(permissions({ ledGroupId: 12, canViewPublishers: true })).flatMap(
      section => section.items,
    )

    expect(items.map(item => item.id)).toEqual(['publishers', 'groups'])
  })

  it('gathers programmes, absences and external speakers in their own section, each behind its own right', () => {
    const programsOf = (granted: Partial<NavigationPermissions>) =>
      buildManagementSections(permissions(granted))
        .find(section => section.id === 'programs')
        ?.items.map(item => item.id)

    expect(programsOf({ canViewPrograms: true, canViewAbsences: true, canViewExternalSpeakers: true })).toEqual([
      'programs',
      'absences',
      'external-speakers',
    ])
    expect(programsOf({ canViewAbsences: true })).toEqual(['absences'])
    expect(programsOf({ canViewExternalSpeakers: true })).toEqual(['external-speakers'])
    // Viewing programmes does not grant seeing other people's absences: the page would turn them away.
    expect(programsOf({ canViewPrograms: true })).toEqual(['programs'])
    expect(programsOf({})).toBeUndefined()
  })

  // « Répétitions » sits under the programmes (D56), for « Gérer » or a kind's own responsible, who may hold no other right.
  it('adds the repetitions page after the programmes, behind its own right', () => {
    const programsOf = (granted: Partial<NavigationPermissions>) =>
      buildManagementSections(permissions(granted))
        .find(section => section.id === 'programs')
        ?.items.map(item => item.id)

    expect(programsOf({ canViewPrograms: true, canViewRepetitions: true, canViewAbsences: true })).toEqual([
      'programs',
      'repetitions',
      'absences',
    ])
    expect(programsOf({ canViewRepetitions: true })).toEqual(['repetitions'])
    // Its own entry lights up there, not « Programmes », whose prefix it shares.
    const items = buildManagementSections(permissions({ canViewPrograms: true, canViewRepetitions: true })).flatMap(
      section => section.items,
    )
    const current = items.filter(item => isNavItemCurrent(item, '/programs/repetitions')).map(item => item.id)
    expect(current).toEqual(['repetitions'])
  })

  // The section reads « Réunions » and takes the attendance page, for whoever may enter the counts.
  it('names the section « Réunions » and adds the attendance page for those who enter it', () => {
    const section = buildManagementSections(permissions({ canViewPrograms: true, canEnterAttendance: true })).find(
      s => s.id === 'programs',
    )

    expect(section?.label()).toBe('Réunions')
    expect(section?.items.map(item => item.id)).toEqual(['programs', 'attendance'])
    expect(
      buildManagementSections(permissions({ canEnterAttendance: true }))
        .find(s => s.id === 'programs')
        ?.items.map(item => item.id),
    ).toEqual(['attendance'])
  })

  it('assembles every section for a full administrator, in stable order', () => {
    const sections = buildManagementSections(
      permissions({
        canViewBoard: true,
        canManageBoard: true,
        canUploadDocument: true,
        canConfigureBoardSections: true,
        canViewPublishers: true,
        canViewActivity: true,
        canViewRoles: true,
        canViewPrograms: true,
        canViewAbsences: true,
        canViewExternalSpeakers: true,
        canViewTerritories: true,
        canViewAttributions: true,
        canManageCampaigns: true,
        canViewProspection: true,
        canManageTerritories: true,
        settingsLinks: [{ key: 'general', href: '/settings/general' }],
      }),
    )
    expect(sections.map(s => s.id)).toEqual(['board', 'assembly', 'programs', 'territories', 'settings'])
    const assembly = sections.find(s => s.id === 'assembly')
    expect(assembly?.items.map(i => i.id)).toEqual(['publishers', 'groups', 'activity', 'organigram'])
    const programs = sections.find(s => s.id === 'programs')
    expect(programs?.items.map(i => i.id)).toEqual(['programs', 'absences', 'external-speakers'])
    const territories = sections.find(s => s.id === 'territories')
    expect(territories?.items.map(i => i.id)).toEqual([
      'attributions',
      'campaigns',
      'territories',
      'prospection',
      'stats',
    ])
  })

  it('shows attributions and campaigns only to those who may open them', () => {
    const territories = (flags: Parameters<typeof permissions>[0]) =>
      buildManagementSections(permissions(flags))
        .find(s => s.id === 'territories')
        ?.items.map(i => i.id)

    // Seeing the territories is not reading their attributions: the page would send the reader away.
    expect(territories({ canViewTerritories: true })).toEqual(['territories'])
    expect(territories({ canViewProspection: true, canViewAttributions: true })).toEqual([
      'attributions',
      'prospection',
    ])
    // Without access to the territories area, the rights alone open nothing.
    expect(territories({ canViewAttributions: true, canManageCampaigns: true })).toBeUndefined()
  })

  it('shows settings when the viewer may open one of its parts', () => {
    const sections = buildManagementSections(
      permissions({ settingsLinks: [{ key: 'users', href: '/settings/users' }] }),
    )
    expect(sections.map(s => s.id)).toEqual(['settings'])
    expect(buildManagementSections(permissions()).map(s => s.id)).toEqual([])
  })
})

describe('buildPersonalItems', () => {
  it('always exposes profile, my territories and my absences', () => {
    expect(buildPersonalItems().map(i => i.id)).toEqual(['profile', 'my-territories', 'my-absences'])
  })
})

describe('isNavItemActive', () => {
  const sections = buildManagementSections(
    permissions({
      canViewPublishers: true,
      canViewActivity: true,
      canViewTerritories: true,
      canViewAttributions: true,
      canManageCampaigns: true,
      canViewPrograms: true,
      canViewAbsences: true,
      canViewExternalSpeakers: true,
    }),
  )
  const assembly = sections.find(s => s.id === 'assembly')
  const territories = sections.find(s => s.id === 'territories')
  const publishersItem = assembly?.items.find(i => i.id === 'publishers')
  const programsItem = sections.find(s => s.id === 'programs')?.items.find(i => i.id === 'programs')
  const territoriesItem = territories?.items.find(i => i.id === 'territories')
  const attributionsItem = territories?.items.find(i => i.id === 'attributions')
  const campaignsItem = territories?.items.find(i => i.id === 'campaigns')

  it('keeps the publishers entry lit on a publisher record page', () => {
    expect(isNavItemActive(publishersItem!, '/publishers/1199/view', false)).toBe(true)
    expect(isNavItemActive(publishersItem!, '/publishers', false)).toBe(true)
  })

  it('yields the activity sibling its own pages', () => {
    expect(isNavItemActive(publishersItem!, '/publishers/activity/pioneers', false)).toBe(false)
  })

  it('keeps the territories entry lit on a territory sheet but not on sibling areas', () => {
    expect(isNavItemActive(territoriesItem!, '/territories/territory/575/view', false)).toBe(true)
    expect(isNavItemActive(territoriesItem!, '/territories/attributions/new', false)).toBe(false)
    expect(isNavItemActive(territoriesItem!, '/territories/buildings', false)).toBe(false)
  })

  it('yields the campaigns their own pages, under the attributions address', () => {
    expect(isNavItemActive(attributionsItem!, '/territories/attributions/new/available-territories', false)).toBe(true)
    expect(isNavItemActive(attributionsItem!, '/territories/attributions/campaigns/4', false)).toBe(false)
    expect(isNavItemActive(campaignsItem!, '/territories/attributions/campaigns/4', true)).toBe(true)
  })

  it('keeps the programmes entry lit on an event but yields absences and speakers their own entries', () => {
    expect(isNavItemActive(programsItem!, '/programs/events/421/view', false)).toBe(true)
    expect(isNavItemActive(programsItem!, '/programs/new', false)).toBe(true)
    expect(isNavItemActive(programsItem!, '/programs/external-speakers', false)).toBe(false)
    expect(isNavItemActive(programsItem!, '/programs/external-speakers/3/edit', false)).toBe(false)
    expect(isNavItemActive(programsItem!, '/programs/days-off', false)).toBe(false)
  })

  it('does not match sibling paths that merely share the prefix string', () => {
    expect(isNavItemActive(publishersItem!, '/publishersAudit', false)).toBe(false)
    expect(isNavItemActive(territoriesItem!, '/territoriesArchive', false)).toBe(false)
    // Exclusion boundaries behave the same way: an activity-adjacent sibling
    // path is NOT excluded, so it still lights the publishers entry.
    expect(isNavItemActive(publishersItem!, '/publishers/activity-report', false)).toBe(true)
  })

  it('falls back to the NavLink state for items without a matcher', () => {
    const home = buildTabBar(permissions())[0]
    expect(isNavItemActive(home, '/anywhere', true)).toBe(true)
    expect(isNavItemActive(home, '/anywhere', false)).toBe(false)
  })
})

describe('isNavItemCurrent', () => {
  const sections = buildManagementSections(
    permissions({
      canViewTerritories: true,
      canViewAttributions: true,
      canManageCampaigns: true,
      canViewProspection: true,
      canManageTerritories: true,
    }),
  )
  const items = sections.flatMap(section => section.items)
  const current = (pathname: string) => items.filter(item => isNavItemCurrent(item, pathname)).map(item => item.id)

  it('lights only « Campagnes » on a campaign page, though it sits under the attributions address', () => {
    expect(current('/territories/attributions/campaigns')).toEqual(['campaigns'])
    expect(current('/territories/attributions/campaigns/14/edit')).toEqual(['campaigns'])
  })

  it('lights only « Attributions » on its own pages', () => {
    expect(current('/territories/attributions')).toEqual(['attributions'])
    expect(current('/territories/attributions/new/available-territories')).toEqual(['attributions'])
  })

  it('lights « Territoires » on « Créer en lot », which is reached from the territories list', () => {
    expect(current('/territories/buildings/split-territories')).toEqual(['territories'])
    expect(current('/territories/buildings/split-territories/phones')).toEqual(['territories'])
  })

  it('keeps « Prospection » for the building lists', () => {
    expect(current('/territories/buildings')).toEqual(['prospection'])
  })

  it('lights the home entry on the home page only', () => {
    const home = buildTabBar(permissions())[0]
    expect(isNavItemCurrent(home, '/')).toBe(true)
    expect(isNavItemCurrent(home, '/territories')).toBe(false)
  })
})

describe('organigram in the assembly section', () => {
  it('points a can-view-roles holder at the chart, not the role list', () => {
    // The organigram is the primary view of congregation structure; the eligibility matrix is a
    // tab on it. Nothing linked to the chart at all before this, so it was reachable only by URL.
    const sections = buildManagementSections(permissions({ canViewRoles: true }))
    const assembly = sections.find(s => s.id === 'assembly')
    const item = assembly?.items.find(i => i.id === 'organigram')

    expect(item?.to).toBe('/congregation/roles/organigram')
    expect(assembly?.items.some(i => i.id === 'roles')).toBe(false)
  })

  it('stays hidden without can-view-roles', () => {
    const sections = buildManagementSections(permissions({ canViewPublishers: true }))
    const assembly = sections.find(s => s.id === 'assembly')

    expect(assembly?.items.some(i => i.id === 'organigram')).toBe(false)
  })

  it('highlights while anywhere under congregation/roles, so the matrix tab keeps it lit', () => {
    const sections = buildManagementSections(permissions({ canViewRoles: true }))
    const item = sections.find(s => s.id === 'assembly')?.items.find(i => i.id === 'organigram')

    expect(item).toBeDefined()
    // Third argument is NavLink's own `isActive`, which is false on the matrix tab because the
    // item points at the chart. `match.prefix` is what keeps the sidebar lit across both tabs.
    expect(isNavItemActive(item as never, '/congregation/roles', false)).toBe(true)
    expect(isNavItemActive(item as never, '/congregation/roles/organigram', true)).toBe(true)
  })
})

describe('navGroupFor', () => {
  it('names the group a page belongs to, for the start of its trail', () => {
    expect(navGroupFor('/publishers')).toBe('Assemblée')
    expect(navGroupFor('/publishers/12/view')).toBe('Assemblée')
    expect(navGroupFor('/programs/events/421')).toBe('Réunions')
    expect(navGroupFor('/programs/external-speakers/3/edit')).toBe('Réunions')
    expect(navGroupFor('/programs/days-off')).toBe('Réunions')
    expect(navGroupFor('/attendance')).toBe('Réunions')
    expect(navGroupFor('/territories/buildings/8/view')).toBe('Territoires')
    expect(navGroupFor('/board/documents')).toBe('Tableau d’affichage')
  })

  it('names no group for pages outside the groups', () => {
    expect(navGroupFor('/')).toBeNull()
    expect(navGroupFor('/me/profile')).toBeNull()
  })

  it('names no group that holds a single page, whose label would repeat the page’s', () => {
    expect(navGroupFor('/settings/users')).toBeNull()
  })

  it('does not take a sibling path that merely shares the prefix', () => {
    expect(navGroupFor('/publishersAudit')).toBeNull()
  })
})

// The way back from an error on a page: the sidebar entry it sits under, among those the viewer may open.
describe('navItemFor', () => {
  const manager = permissions({
    canViewPublishers: true,
    canViewActivity: true,
    canViewPrograms: true,
    canViewAbsences: true,
    canViewTerritories: true,
    canViewAttributions: true,
    canManageCampaigns: true,
    settingsLinks: [{ key: 'general', href: '/settings/general' }],
  })

  it.each([
    ['/publishers/412/view', 'publishers'],
    ['/publishers/activity/2026-10', 'activity'],
    ['/programs/4053/edit', 'programs'],
    ['/programs/days-off/12', 'absences'],
    ['/territories/attributions/campaigns/3', 'campaigns'],
    ['/territories/attributions/88', 'attributions'],
    ['/settings/users/4', 'settings'],
    ['/me/days-off/3/edit', 'my-absences'],
  ])('leads from %s back to %s', (pathname, id) => {
    expect(navItemFor(pathname, manager)?.id).toBe(id)
  })

  // The entry's own page failing would lead straight back to the same error.
  it.each(['/publishers', '/programs', '/settings'])('offers no way back from the entry itself (%s)', pathname => {
    expect(navItemFor(pathname, manager)).toBeNull()
  })

  it('offers no way back from home', () => {
    expect(navItemFor('/', manager)).toBeNull()
  })

  it('offers no entry the viewer may not open', () => {
    expect(navItemFor('/publishers/412/view', permissions({ canViewPrograms: true }))).toBeNull()
  })
})
