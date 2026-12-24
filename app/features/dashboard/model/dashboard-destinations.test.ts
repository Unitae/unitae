import { describe, expect, it } from 'vitest'

import { canEnterPublishersArea } from '~/features/publishers'
import { canEnterTerritoriesArea } from '~/features/territories'
import { Permission } from '~/shared/types/permission'

import { dashboardCreations } from './dashboard-creations'
import { type DashboardViewer, dashboardVisibility } from './dashboard-visibility'

// Every link and shortcut the dashboard grants must lead to a page that accepts its viewer. For each persona of the
// « who sees what » table, this walks what dashboardVisibility grants and checks the viewer against the guard of the
// destination the grant names.
//
// The guards are those of the destinations: the area doors where the destination exports one (canEnterPublishersArea,
// canEnterTerritoriesArea), otherwise the permission the destination's loader requires (named in each guard, read from
// its route file). Limits: data-dependent guards are modelled from the persona itself. A group page opens to a leader
// of that group (member.responsibleFor / deputyFor). A programme creation follows the kind's responsibility the loader
// reads (createsProgrammes), as the programmes list does. The guards do not check a row (a publisher, a territory, a
// programme), only the door the destination's loader asks for first.

type Member = NonNullable<DashboardViewer['member']>

interface Persona {
  permissions: Permission[]
  member: Member | null
  createsProgrammes?: boolean
}

interface Viewer {
  permissions: ReadonlySet<Permission>
  member: Member | null
  createsProgrammes?: boolean
}

interface Destination {
  route: string
  reaches: (viewer: Viewer) => boolean
}

const has = (viewer: Viewer, permission: Permission) => viewer.permissions.has(permission)
const inPublishersArea = (viewer: Viewer) => canEnterPublishersArea(viewer.permissions, viewer.member)
const leadsGroup = (viewer: Viewer, groupId: number) =>
  viewer.member?.responsibleFor?.id === groupId || viewer.member?.deputyFor?.id === groupId

const ACTIVITY_PAGE: Destination = {
  route: '/publishers/activity',
  reaches: v => inPublishersArea(v) && has(v, Permission.CanViewActivity),
}
const PIONEERS_PAGE: Destination = {
  route: '/publishers/activity/pioneers',
  reaches: v => inPublishersArea(v) && has(v, Permission.CanViewActivity),
}
const PUBLISHER_PAGE: Destination = {
  route: '/publishers/:id/view',
  reaches: v => inPublishersArea(v) && has(v, Permission.CanViewPublishers),
}
const PUBLISHERS_INDEX: Destination = {
  route: '/publishers',
  reaches: v => inPublishersArea(v) && has(v, Permission.CanViewPublishers),
}
const NEW_PUBLISHER: Destination = {
  route: '/publishers/new',
  reaches: v => inPublishersArea(v) && has(v, Permission.CanManagePublishers),
}
const GROUP_PAGE = (groupId: number): Destination => ({
  route: `/groups/${groupId}/view`,
  reaches: v => inPublishersArea(v) && (has(v, Permission.CanViewPublishers) || leadsGroup(v, groupId)),
})
const PROGRAMS_INDEX: Destination = {
  route: '/programs',
  reaches: v => has(v, Permission.CanViewPrograms),
}
const PROGRAMS_EVENT: Destination = {
  route: '/programs/events/:id',
  reaches: v => has(v, Permission.CanViewPrograms),
}
const PROGRAMS_NEW: Destination = {
  route: '/programs/new',
  // The loader: « Gérer », or the kind's own responsible (the programmes list's rule, read on the server).
  reaches: v => has(v, Permission.CanManagePrograms) || v.createsProgrammes === true,
}
const ATTRIBUTION_PICKER: Destination = {
  route: '/territories/attributions/new/available-territories',
  reaches: v => canEnterTerritoriesArea(v.permissions) && has(v, Permission.CanManageTerritoryAttributions),
}
const BOARD: Destination = { route: '/board', reaches: v => has(v, Permission.CanViewBoard) }
const BOARD_UPLOAD: Destination = {
  route: '/board/documents/new',
  reaches: v => has(v, Permission.CanUploadBoardDocuments),
}
const ABSENCE_FORM: Destination = { route: '/me/days-off/new', reaches: v => v.member != null }
const ROLE_FORM: Destination = {
  route: '/congregation/roles/organigram?new=1',
  reaches: v => has(v, Permission.CanManageRoles),
}

const member = (overrides: Partial<Member> = {}): Member => ({
  publisherGroupId: 7,
  responsibleFor: null,
  deputyFor: null,
  ...overrides,
})

const PERSONAS: Record<string, Persona> = {
  'a publisher with board access': { permissions: [Permission.CanViewBoard], member: member() },
  'a group overseer': {
    permissions: [Permission.CanViewBoard],
    member: member({ responsibleFor: { id: 7 } }),
  },
  'a group assistant of another group': {
    permissions: [],
    member: member({ deputyFor: { id: 9 }, publisherGroupId: 7 }),
  },
  'the secretary': {
    permissions: [Permission.CanViewActivity, Permission.CanRecordActivity, Permission.CanViewPublishers],
    member: member(),
  },
  'an activity reader without the publishers area': { permissions: [Permission.CanViewActivity], member: member() },
  'the territory servant': {
    permissions: [
      Permission.CanViewTerritories,
      Permission.CanViewTerritoryAttributions,
      Permission.CanManageTerritoryAttributions,
      Permission.CanViewPublishers,
    ],
    member: member(),
  },
  'the programme coordinator': {
    permissions: [Permission.CanViewPrograms, Permission.CanManagePrograms, Permission.CanAssignProgramParts],
    member: member(),
  },
  'a kind’s own responsible': {
    permissions: [Permission.CanViewPrograms],
    member: member(),
    createsProgrammes: true,
  },
  'the roll keeper': { permissions: [Permission.CanManagePublishers, Permission.CanViewPublishers], member: member() },
  'an uploader of documents': {
    permissions: [Permission.CanViewBoard, Permission.CanUploadBoardDocuments],
    member: member(),
  },
  administrator: { permissions: Object.values(Permission), member: member({ responsibleFor: { id: 7 } }) },
}

/** Each link or shortcut a persona's dashboard shows, named by the grant it comes from, with its destination. */
function linksOf(persona: Persona): [grant: string, destination: Destination][] {
  const permissions = new Set(persona.permissions)
  const viewer: Viewer = { permissions, member: persona.member, createsProgrammes: persona.createsProgrammes }
  const visibility = dashboardVisibility({
    permissions,
    member: persona.member,
    createsProgrammes: persona.createsProgrammes,
  })
  const links: [string, Destination][] = []

  if (visibility.personal) links.push(['my absences', ABSENCE_FORM])
  if (visibility.activity?.canRecord) links.push(['Activity: enter a report', ACTIVITY_PAGE])
  if (visibility.activity?.canOpenPioneers) {
    links.push(['Activity: view pioneers', PIONEERS_PAGE], ['Activity: card title', ACTIVITY_PAGE])
  }
  if (visibility.activity?.canOpenPublisher) links.push(['Activity: a pioneer’s name', PUBLISHER_PAGE])
  if (visibility.group) {
    links.push(['Group: card title and view', GROUP_PAGE(visibility.group.groupId)])
    if (visibility.group.canRecord) links.push(['Group: enter a report', GROUP_PAGE(visibility.group.groupId)])
  }
  if (visibility.roll) {
    links.push(['Roll: view publishers', PUBLISHERS_INDEX], ['Roll: new publisher', NEW_PUBLISHER])
  }
  if (visibility.programmes) {
    links.push(['Programmes: view events', PROGRAMS_INDEX], ['Programmes: open slots', PROGRAMS_EVENT])
    if (visibility.programmes.canCreate) links.push(['Programmes: new event', PROGRAMS_NEW])
  }
  if (visibility.territories?.canAssign) links.push(['Territories: assign', ATTRIBUTION_PICKER])
  if (visibility.documents) links.push(['Board: view', BOARD])
  if (visibility.documents?.canUpload) links.push(['Board: upload', BOARD_UPLOAD])

  // « Nouveau » offers the same destinations as the cards, from the same visibility.
  for (const creation of dashboardCreations(visibility, permissions)) {
    const destination = {
      absence: ABSENCE_FORM,
      attribution: ATTRIBUTION_PICKER,
      programme: PROGRAMS_NEW,
      publisher: NEW_PUBLISHER,
      'board-document': BOARD_UPLOAD,
      role: ROLE_FORM,
    }[creation.key]
    links.push([`New menu: ${creation.key}`, destination])
  }

  return links.map(([grant, destination]) => {
    if (!destination.reaches(viewer)) throw new Error(`${grant} leads to ${destination.route}, which turns them away`)
    return [grant, destination]
  })
}

describe('dashboard links reach their destinations', () => {
  it.each(Object.entries(PERSONAS))('for %s, every link is one their destination accepts', (_name, persona) => {
    // linksOf throws on the first grant the destination turns away, so reaching the assertion means all pass.
    expect(() => linksOf(persona)).not.toThrow()
  })

  // A guard that let everything through would pass the loop above: the grants themselves are pinned for two personas.
  it('gives a plain publisher with board access their absences and the board, and nothing else', () => {
    expect(linksOf(PERSONAS['a publisher with board access']).map(([grant]) => grant)).toEqual([
      'my absences',
      'Board: view',
      'New menu: absence',
    ])
  })

  it('gives the administrator every grant the table exercises', () => {
    expect(linksOf(PERSONAS.administrator).length).toBeGreaterThan(10)
  })

  it('does not grant the Activity shortcuts to a reader the publishers area turns away', () => {
    const grants = linksOf(PERSONAS['an activity reader without the publishers area']).map(([grant]) => grant)
    expect(grants).not.toContain('Activity: enter a report')
    expect(grants).not.toContain('Activity: view pioneers')
  })
})
