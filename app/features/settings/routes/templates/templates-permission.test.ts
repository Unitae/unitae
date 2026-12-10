import { beforeEach, describe, expect, it, vi } from 'vitest'

// A meeting type is the templates' managers' (CanManageProgramTemplates), and its own responsible's: a
// programme reader or a programme manager without either is sent away from the list, the type's panel and its
// actions, and nothing is written. Services are stubbed: nothing here reaches a database.

const { calls, own, actors } = vi.hoisted(() => ({
  calls: [] as string[],
  own: { kinds: [] as number[] },
  /** Who each type action was run as: a kind's responsible never as a manager. */
  actors: [] as { isManager: boolean; managesPrograms: boolean }[],
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  // A stored responsible (99) the list does not offer: its name is read for the panel.
  withScopeFromContext: (_context: unknown, run: (db: unknown, congregationId: number) => unknown) =>
    run({ role: { findFirst: async () => ({ id: 99, key: 'brother', name: null, isBuiltIn: true }) } }, 1),
}))
vi.mock('~/features/events/index.server', () => ({
  kindFieldsOf: vi.fn(async () => []),
  audienceOf: vi.fn(async () => null),
  audienceChoices: vi.fn(async () => ({ groups: [], roles: [], people: [] })),
  getTemplates: vi.fn(async () => {
    calls.push('getTemplates')
    return []
  }),
  kindHabits: vi.fn(async () => new Map()),
  canChangeEventsOfKind: vi.fn(
    async (_db: unknown, can: (p: string) => boolean, _user: number, kindId: number) =>
      can('can-manage-programs') || own.kinds.includes(kindId),
  ),
  // The kinds whose own responsible the caller is: none unless a case says so.
  responsibleKindIds: vi.fn(async () => own.kinds),
  canEditKindSettings: vi.fn(
    async (_db: unknown, can: (p: string) => boolean, _user: number, kindId: number) =>
      can('can-manage-program-templates') || own.kinds.includes(kindId),
  ),
}))
vi.mock('~/shared/domain/settings.server', () => ({ getBoolSetting: vi.fn(async () => false) }))
vi.mock('~/features/settings/server/template-page.queries', () => ({
  getTemplatePage: vi.fn(async () => {
    calls.push('getTemplatePage')
    // The whole type, its parts and services with it, as getTemplateById reads it.
    return {
      template: {
        id: 4,
        key: 'midweek-meeting',
        name: 'Réunion de semaine',
        color: '#0b6e75',
        attendanceKind: 'midweek',
        responsibleRoleId: 99,
        parts: [{ id: 1, name: 'Joyaux' }],
        serviceParts: [{ id: 2, name: 'Sono' }],
        responsibles: [],
      },
      eventCount: 3,
      scheduleTemplates: [],
      allScheduleTemplates: [],
      roles: [{ id: 6, label: 'Prédication' }],
    }
  }),
}))
vi.mock('./_template-action.server', () => ({
  handleTemplateAction: vi.fn(
    async (_db: unknown, _id: number, _form: unknown, actor: { isManager: boolean; managesPrograms: boolean }) => {
      calls.push('handleTemplateAction')
      actors.push(actor)
      return { kind: 'saved', message: 'ok' }
    },
  ),
}))

const { Permission } = await import('~/shared/types/permission')
const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const list = await import('./list')
const m = await import('~/i18n/paraglide/messages')
const { getTemplates } = await import('~/features/events/index.server')
const template = await import('./template')

const URL = 'https://unitae.example.test/settings/templates'
const OTHER_RIGHTS = [[Permission.CanViewPrograms], [Permission.CanManagePrograms], []]

beforeEach(() => {
  calls.length = 0
  own.kinds = []
  actors.length = 0
})

describe('the meeting types list', () => {
  it('runs a manager’s type actions as a manager', async () => {
    await list.action({
      request: formRequest(URL, { intent: 'update-template', typeId: '5', name: 'Renommée' }),
      params: {},
      context: routeContext([Permission.CanManageProgramTemplates]),
    } as never)
    expect(actors).toMatchObject([{ isManager: true, managesPrograms: false }])
  })

  it('says whether the manager manages programmes too', async () => {
    await list.action({
      request: formRequest(URL, { intent: 'duplicate', typeId: '5' }),
      params: {},
      context: routeContext([Permission.CanManageProgramTemplates, Permission.CanManagePrograms]),
    } as never)
    expect(actors).toMatchObject([{ isManager: true, managesPrograms: true }])
  })

  it('shows the types to a template manager', async () => {
    const result = await list.loader({
      request: new Request(URL),
      params: {},
      context: routeContext([Permission.CanManageProgramTemplates]),
    } as never)
    expect(result).toMatchObject({ templates: [] })
  })

  it.each(OTHER_RIGHTS)('sends anyone else back to Réglages (%s)', async (...rights) => {
    const response = await respond(() =>
      list.loader({ request: new Request(URL), params: {}, context: routeContext(rights) } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings')
    expect(calls).toEqual([])
  })
})

describe('the meeting types list, for a kind’s own responsible', () => {
  it('shows them their kinds alone, never a built-in one', async () => {
    own.kinds = [4, 6]
    vi.mocked(getTemplates).mockResolvedValueOnce([
      {
        id: 4,
        key: 'midweek-meeting',
        name: 'Semaine',
        _count: {},
        scheduleTemplates: [],
        responsibleRole: { id: 3, key: 'coordinator', name: null },
      },
      { id: 5, key: 'weekend-meeting', name: 'Week-end', _count: {}, scheduleTemplates: [], responsibleRole: null },
      // A built-in kind they would somehow answer for: never listed to them.
      { id: 6, key: 'freeform', name: 'Autre évènement', _count: {}, scheduleTemplates: [], responsibleRole: null },
    ] as never)
    const result = (await list.loader({
      request: new Request(URL),
      params: {},
      context: routeContext([]),
    } as never)) as {
      templates: { id: number; responsible: unknown }[]
      builtIn: unknown[]
      isManager: boolean
      showsAttendance: unknown
    }
    // Its row names the kind's own responsible.
    expect(result.templates).toMatchObject([{ id: 4, responsible: { id: 3, key: 'coordinator', name: null } }])
    expect(result).toMatchObject({ builtIn: [], isManager: false, showsAttendance: null })
  })

  it('takes their actions on their kind, and refuses another kind', async () => {
    own.kinds = [4]
    await list.action({
      request: formRequest(URL, { intent: 'update-template', typeId: '4', name: 'Renommée' }),
      params: {},
      context: routeContext([]),
    } as never)
    expect(calls).toEqual(['handleTemplateAction'])
    // As a non-manager: never its attendance, its own responsible, duplicating or deleting it.
    expect(actors).toMatchObject([{ isManager: false }])
    calls.length = 0
    // Another kind: told in the open panel, nothing run.
    const refused = (await list.action({
      request: formRequest(URL, { intent: 'update-template', typeId: '5', name: 'Renommée' }),
      params: {},
      context: routeContext([]),
    } as never)) as { data: { error: Record<string, string[]> }; init: { status: number } }
    expect(refused.init.status).toBe(403)
    expect(refused.data.error['']).toHaveLength(1)
    expect(calls).toEqual([])
  })

  it('opens their kind in the panel, never another', async () => {
    own.kinds = [4]
    const rows = [
      { id: 4, key: 'midweek-meeting', name: 'Semaine', _count: {}, scheduleTemplates: [], responsibleRole: null },
      { id: 5, key: 'weekend-meeting', name: 'Week-end', _count: {}, scheduleTemplates: [], responsibleRole: null },
    ]
    const open = async (typeId: number) => {
      vi.mocked(getTemplates).mockResolvedValueOnce(rows as never)
      return (await list.loader({
        request: new Request(`${URL}?type=${typeId}`),
        params: {},
        context: routeContext([]),
      } as never)) as { type: { roles: unknown[]; storedRole: unknown } | null }
    }
    expect((await open(5)).type).toBeNull()
    expect(calls).not.toContain('getTemplatePage')
    // Who answers for it is the managers' to set: no role to pick from.
    expect((await open(4)).type).toMatchObject({ roles: [], storedRole: null })
    expect(calls).toContain('getTemplatePage')
  })

  it('tells them in the panel when they change another kind', async () => {
    own.kinds = [4]
    const refused = (await list.action({
      request: formRequest(URL, { intent: 'update-template', name: 'Autre', typeId: '5' }),
      params: {},
      context: routeContext([]),
    } as never)) as { data: { error: Record<string, string[]> }; init: { status: number } }
    expect(refused.init.status).toBe(403)
    expect(refused.data.error['']).toEqual([m.settings_template_not_yours()])
    expect(calls).toEqual([])
  })

  it('leaves « Afficher l’assistance sur le programme » to the managers', async () => {
    own.kinds = [4]
    const response = await respond(() =>
      list.action({
        request: formRequest(URL, { intent: 'programme-attendance', on: 'true' }),
        params: {},
        context: routeContext([]),
      } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings')
  })
})

// A type's own page became its side panel on the list: the old address leads there, reading nothing.
describe('a meeting type’s old page', () => {
  it('leads to the type in the list’s panel, before reading anything', async () => {
    const response = await respond(() =>
      template.loader({
        request: new Request(`${URL}/270`),
        params: { templateId: '270' },
        context: routeContext([]),
      } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings/templates?type=270')
    expect(calls).toEqual([])
  })
  it.each(OTHER_RIGHTS)('sends a post from anyone else back to Réglages (%s)', async (...rights) => {
    const response = await respond(() =>
      template.action({
        request: formRequest(`${URL}/270`, { intent: 'update-template' }),
        params: { templateId: '270' },
        context: routeContext(rights),
      } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings')
  })

  it('sends a post from a tab left on it to the panel, writing nothing', async () => {
    const response = await respond(() =>
      template.action({
        request: formRequest(`${URL}/270`, { intent: 'update-template', name: 'Renommée' }),
        params: { templateId: '270' },
        context: routeContext([Permission.CanManageProgramTemplates]),
      } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings/templates?type=270')
    expect(calls).toEqual([])
  })
})

describe('a meeting type’s side panel', () => {
  it.each(OTHER_RIGHTS)('refuses its actions to anyone else, writing nothing (%s)', async (...rights) => {
    const response = await respond(() =>
      list.action({
        request: formRequest(URL, { intent: 'update-template', typeId: '270', name: 'Renommée' }),
        params: {},
        context: routeContext(rights),
      } as never),
    )
    expect(response.headers.get('Location')).toBe('/settings')
    expect(calls).toEqual([])
  })

  it('sends the type’s own fields only: its parts and services are « Modèles de planning »’s', async () => {
    vi.mocked(getTemplates).mockResolvedValueOnce([
      {
        id: 4,
        key: 'midweek-meeting',
        name: 'Réunion de semaine',
        _count: {},
        scheduleTemplates: [],
      },
    ] as never)
    const result = (await list.loader({
      request: new Request(`${URL}?type=4`),
      params: {},
      context: routeContext([Permission.CanManageProgramTemplates]),
    } as never)) as { type: { template: Record<string, unknown>; eventCount: number; roles: unknown } }
    expect(Object.keys(result.type.template).sort()).toEqual(
      [
        'attendanceKind',
        'color',
        'durationDays',
        'key',
        'name',
        'proposesWorkbook',
        'responsibleRoleId',
        'wholeDays',
      ].sort(),
    )
    expect(result.type.eventCount).toBe(3)
    // Who answers for it is the managers' to set: the roles to pick from, and the stored one the list no longer offers.
    expect(result.type).toMatchObject({ roles: [{ id: 6 }], storedRole: { id: 99 } })
  })

  it('opens no panel for a type the list does not hold', async () => {
    const result = (await list.loader({
      request: new Request(`${URL}?type=999`),
      params: {},
      context: routeContext([Permission.CanManageProgramTemplates]),
    } as never)) as { type: unknown }
    expect(result.type).toBeNull()
    expect(calls).not.toContain('getTemplatePage')
  })
})
