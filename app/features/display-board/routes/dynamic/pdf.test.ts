import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDynamicPdfCache } from '~/features/display-board/server/dynamic-pdf-cache.server'

// The PDF URL is guessable, so the loader must be guarded exactly like the viewer: board
// permission plus the section visibility filter in the query. It reads the same data as the viewer, and refuses a document
// that would print as a blank page — the viewer hides its button for exactly those.

// What the scope and the render did, in order: the sheet must be rendered only once the scope has closed.
const scope = vi.hoisted(() => ({ open: false, renderedWhileOpen: [] as boolean[] }))

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

const settingsFindFirst = vi.fn()
const fakeDb = {
  boardDynamicDocumentSettings: { findFirst: settingsFindFirst },
  // A programme's duties schedules, for titling its services: none here.
  schedule: { findMany: () => Promise.resolve([]) },
}

const requirePermission = vi.fn()
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  permissionsContext,
  congregationContext,
  requirePermission,
  withScopeFromContext: async (_context: unknown, fn: (db: unknown) => unknown) => {
    scope.open = true
    try {
      return await fn(fakeDb)
    } finally {
      scope.open = false
    }
  },
}))

const renderPdfResponse = vi.fn(() => {
  scope.renderedWhileOpen.push(scope.open)
  return new Response('%PDF', { status: 200 })
})
vi.mock('~/shared/infra/pdf.server', () => ({
  renderPdfResponse,
  sanitizeFilename: (name: string) => name,
}))

// The sheets pull in @react-pdf/renderer and font files — irrelevant to the guards.
const SHEET = { sheet: 'built' }
const buildBoardSheet = vi.fn()
vi.mock('~/features/display-board/ui/dynamic/pdf/board-sheet', () => ({ buildBoardSheet }))

const getDynamicDocumentData = vi.fn()
vi.mock('~/features/display-board/server/dynamic-documents.server', () => ({ getDynamicDocumentData }))
// Paper shows the events for everyone only: a sentinel, so the tests can prove who the data is read as.
const NO_ACCOUNT = { marker: 'a reader without an account' }
vi.mock('~/features/events/index.server', () => ({ NO_ACCOUNT }))
// A sentinel, so the tests can prove the filter lands inside the query itself.
const VISIBLE_SECTIONS = { OR: [{ marker: 'visible-to-this-account' }] }
const buildSectionVisibilityFilter = vi.fn()
vi.mock('~/features/display-board/server/section-visibility.server', () => ({ buildSectionVisibilityFilter }))
vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const { Permission } = await import('~/shared/types/permission')
const { DynamicType } = await import('~/features/display-board/model/dynamic-document.type')
const { loader } = await import('./pdf')

const context = {
  get: (key: symbol) => {
    if (key === permissionsContext) return new Set()
    // displayName is the resolved public name (displayName ?? name) — what every header shows.
    if (key === congregationContext) return { displayName: 'Assemblée de Lyon', timezone: 'Pacific/Noumea' }
    return { id: 1, congregationId: 10 }
  },
}

function download(search = '') {
  return loader({
    request: new Request(`http://localhost/board/dynamic/5/pdf${search}`),
    context,
    params: { dynamicId: '5' },
  } as never)
}

function documentSettings(dynamicType: string, title: string) {
  return { id: 5, dynamicType, dynamicRef: null, title, showServices: false, dynamicConfig: null }
}

/** What the sheet was built from: its data, its appearance and its options. */
function builtSheet(): { data: Record<string, unknown>; appearance: unknown; options: Record<string, unknown> } {
  const [data, appearance, options] = buildBoardSheet.mock.calls[0] ?? []
  return { data, appearance, options }
}

// « Now » is mid-October in Nouméa: the programme sheet prints October and November.
const NOW = new Date('2026-10-15T01:00:00Z')
const meeting = (id: number, day: string) => ({ id, templateId: 3, startDate: new Date(`${day}T08:00:00Z`) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  scope.renderedWhileOpen.length = 0
  buildBoardSheet.mockResolvedValue(SHEET)
  buildSectionVisibilityFilter.mockResolvedValue(VISIBLE_SECTIONS)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the dynamic document PDF loader', () => {
  it('requires the board permission before reading anything', async () => {
    requirePermission.mockImplementationOnce(() => {
      throw new Response(null, { status: 403 })
    })

    await expect(async () => download()).rejects.toMatchObject({ status: 403 })
    expect(requirePermission).toHaveBeenCalledWith(expect.anything(), Permission.CanViewBoard)
    expect(settingsFindFirst).not.toHaveBeenCalled()
  })

  it('looks the document up through this account’s section visibility, inside the query', async () => {
    settingsFindFirst.mockResolvedValue(null)

    await expect(download()).rejects.toMatchObject({ status: 302 })
    expect(buildSectionVisibilityFilter).toHaveBeenCalledWith(fakeDb, 1, 10)
    expect(settingsFindFirst).toHaveBeenCalledWith({
      where: { id: 5, congregationId: 10, section: VISIBLE_SECTIONS },
    })
  })

  it('refuses an id that the visibility filter does not surface', async () => {
    // The filter lives inside the query: a document in a section the viewer's roles do not
    // cover simply does not come back, exactly as on the board itself.
    settingsFindFirst.mockResolvedValue(null)

    await expect(download()).rejects.toMatchObject({ status: 302 })
    expect(renderPdfResponse).not.toHaveBeenCalled()
  })

  it.each([
    [DynamicType.Organigram, { type: DynamicType.Organigram, tree: [] }],
    [DynamicType.PublisherGroups, { type: DynamicType.PublisherGroups, groups: [] }],
    [DynamicType.Pioneers, { type: DynamicType.Pioneers, pioneers: [] }],
    [DynamicType.Programme, { type: DynamicType.Programme, events: [], showServices: false, config: null }],
    [DynamicType.EventsList, { type: DynamicType.EventsList, plan: { groups: [], text: [] } }],
  ])('refuses an empty %s document rather than printing a blank page', async (dynamicType, data) => {
    settingsFindFirst.mockResolvedValue(documentSettings(dynamicType, 'Document'))
    getDynamicDocumentData.mockResolvedValue(data)

    await expect(download()).rejects.toMatchObject({ status: 302 })
    expect(renderPdfResponse).not.toHaveBeenCalled()
  })

  it('prints a configured events list as its plan, named by its title', async () => {
    const plan = {
      groups: [
        {
          kindId: 10,
          name: 'Convention',
          entries: [{ id: 1, title: 'Congrès', when: ['lundi 4 janvier 2027'], fields: [] }],
        },
      ],
      text: [],
    }
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.EventsList, 'Évènements'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.EventsList, plan })

    const response = await download()

    expect(response.status).toBe(200)
    expect(builtSheet().data).toMatchObject({ type: DynamicType.EventsList, plan })
    expect(renderPdfResponse).toHaveBeenCalledWith(SHEET, 'évènements.pdf', { demo: false })
  })

  it('prints a configured programme with the board choices', async () => {
    const events = [meeting(1, '2026-10-18')]
    const config = { templates: [{ templateId: 3, parts: true, services: false }], groupBy: 'template' }
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Programme, events, showServices: false, config })

    const response = await download()

    expect(response.status).toBe(200)
    expect(builtSheet().data).toMatchObject({ type: DynamicType.Programme, events, config })
    expect(builtSheet().options).toMatchObject({ title: 'Réunions', congregationName: 'Assemblée de Lyon' })
    expect(renderPdfResponse).toHaveBeenCalledWith(SHEET, 'réunions.pdf', { demo: false })
  })

  it('prints this month and the next of the programme, on the congregation’s clock', async () => {
    // 30 November 20:00 UTC is already 1 December in Nouméa (UTC+11): past the window.
    const events = [
      meeting(1, '2026-10-01'),
      meeting(2, '2026-11-29'),
      { ...meeting(3, '2026-11-30'), startDate: new Date('2026-11-30T20:00:00Z') },
    ]
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Programme, events, showServices: false, config: null })

    await download()

    expect((builtSheet().data.events as { id: number }[]).map(event => event.id)).toEqual([1, 2])
    expect(builtSheet().options).toMatchObject({ timezone: 'Pacific/Noumea', asOf: NOW })
  })

  it('refuses a programme with nothing this month or the next rather than print a blank page', async () => {
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({
      type: DynamicType.Programme,
      events: [meeting(1, '2027-02-10')],
      showServices: false,
      config: null,
    })

    await expect(download()).rejects.toMatchObject({ status: 302 })
    expect(renderPdfResponse).not.toHaveBeenCalled()
  })

  it('prints a deep-linked meeting even past the window', async () => {
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({
      type: DynamicType.Programme,
      events: [meeting(41, '2026-10-20'), meeting(42, '2027-02-10')],
      showServices: false,
      config: null,
    })

    await download('?eventId=42')

    expect((builtSheet().data.events as { id: number }[]).map(event => event.id)).toEqual([42])
  })

  it('prints only the deep-linked event when the viewer was opened on one', async () => {
    // Notification emails open the viewer on a single event; its download button forwards the id
    // so the file matches what the reader is looking at.
    const events = [meeting(41, '2026-10-18'), meeting(42, '2026-10-21')]
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Programme, events, showServices: false, config: null })

    await download('?eventId=42')

    expect(builtSheet().data.events).toEqual([events[1]])
  })

  it('prints the whole programme when the deep-linked event is not in it', async () => {
    const events = [meeting(41, '2026-10-18')]
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Programme, events, showServices: false, config: null })

    await download('?eventId=99')

    expect(builtSheet().data.events).toEqual(events)
  })

  it('ignores a malformed event id, like the viewer', async () => {
    const events = [meeting(41, '2026-10-18')]
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, 'Réunions'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Programme, events, showServices: false, config: null })

    await download('?eventId=41abc')

    expect(builtSheet().data.events).toEqual(events)
  })

  it('names an untitled programme’s file after its type', async () => {
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Programme, ''))
    getDynamicDocumentData.mockResolvedValue({
      type: DynamicType.Programme,
      events: [meeting(1, '2026-10-18')],
      showServices: false,
      config: null,
    })

    await download()

    expect(renderPdfResponse).toHaveBeenCalledWith(SHEET, 'programme.pdf', { demo: false })
  })

  it('refuses a document whose data cannot be read, such as an unknown type', async () => {
    settingsFindFirst.mockResolvedValue(documentSettings('unknown-type', 'Document'))
    getDynamicDocumentData.mockResolvedValue(null)

    await expect(download()).rejects.toMatchObject({ status: 302 })
    expect(renderPdfResponse).not.toHaveBeenCalled()
  })

  it('reads what the viewer shows, as a reader without an account: paper holds the events for everyone only', async () => {
    settingsFindFirst.mockResolvedValue({
      ...documentSettings(DynamicType.PublisherGroups, 'Groupes'),
      dynamicRef: 'ref',
      showServices: true,
      dynamicConfig: { any: 'config' },
    })
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.PublisherGroups, groups: [{ id: 1 }] })

    await download()

    expect(getDynamicDocumentData).toHaveBeenCalledWith(fakeDb, DynamicType.PublisherGroups, 'ref', 10, NO_ACCOUNT, {
      showServices: true,
      dynamicConfig: { any: 'config' },
      // The sheet reads last week as the viewer does, for the programme's attendance line.
      attendance: { timeZone: expect.any(String), now: expect.any(Date) },
    })
  })

  it.each([
    [DynamicType.Organigram, { type: DynamicType.Organigram, tree: [{ id: 1 }] }],
    [DynamicType.PublisherGroups, { type: DynamicType.PublisherGroups, groups: [{ id: 1 }] }],
    [DynamicType.Pioneers, { type: DynamicType.Pioneers, pioneers: [{ id: 1 }] }],
  ])('renders the %s sheet with its data, title and filename', async (dynamicType, data) => {
    settingsFindFirst.mockResolvedValue(documentSettings(dynamicType, 'Mon Document'))
    getDynamicDocumentData.mockResolvedValue(data)

    const response = await download()

    expect(response.status).toBe(200)
    expect(builtSheet().data).toEqual(data)
    expect(builtSheet().appearance).toEqual({
      typeface: 'fira',
      accent: 'teal',
      layout: expect.any(String),
      options: {},
    })
    expect(builtSheet().options).toMatchObject({ title: 'Mon Document' })
    expect(renderPdfResponse).toHaveBeenCalledWith(SHEET, 'mon document.pdf', { demo: false })
  })

  it.each([
    [DynamicType.Organigram, { type: DynamicType.Organigram, tree: [{ id: 1 }] }, 'organigramme.pdf'],
    [
      DynamicType.PublisherGroups,
      { type: DynamicType.PublisherGroups, groups: [{ id: 1 }] },
      'groupes de prédication.pdf',
    ],
    [DynamicType.Pioneers, { type: DynamicType.Pioneers, pioneers: [{ id: 1 }] }, 'pionniers.pdf'],
  ])('falls back to a per-type filename for a %s whose title sanitizes to nothing', async (type, data, expected) => {
    settingsFindFirst.mockResolvedValue(documentSettings(type, ''))
    getDynamicDocumentData.mockResolvedValue(data)

    await download()

    expect(renderPdfResponse).toHaveBeenCalledWith(expect.anything(), expected, { demo: false })
  })

  it('prints the sheet in the look and layout chosen for the document', async () => {
    settingsFindFirst.mockResolvedValue({
      ...documentSettings(DynamicType.PublisherGroups, 'Groupes'),
      appearance: { typeface: 'serif', accent: 'wine', layout: 'bands' },
    })
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.PublisherGroups, groups: [{ id: 1 }] })

    await download()

    expect(builtSheet().appearance).toEqual({ typeface: 'serif', accent: 'wine', layout: 'bands', options: {} })
  })

  it('prints a document never given a look in the defaults', async () => {
    settingsFindFirst.mockResolvedValue({
      ...documentSettings(DynamicType.Organigram, 'Organigramme'),
      appearance: null,
    })
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Organigram, tree: [{ id: 1 }] })

    await download()

    expect(builtSheet().appearance).toEqual({ typeface: 'fira', accent: 'teal', layout: 'leader', options: {} })
  })

  it('prints the congregation’s display name, not the raw provisioning name', async () => {
    // On managed hosting `Congregation.name` is the provisioning-time value; the name the
    // congregation actually chose lives in displayName, resolved by congregationContext.
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.Organigram, 'Organigramme'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.Organigram, tree: [{ id: 1 }] })

    await download()

    expect(builtSheet().options.congregationName).toBe('Assemblée de Lyon')
  })

  it('renders the sheet after its database scope has closed, so a render holds no pool connection', async () => {
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.EventsList, 'Évènements'))
    getDynamicDocumentData.mockResolvedValue({
      type: DynamicType.EventsList,
      plan: {
        groups: [
          {
            kindId: 10,
            name: 'Convention',
            entries: [{ id: 1, title: 'Congrès', when: ['lundi 4 janvier 2027'], fields: [] }],
          },
        ],
        text: [],
      },
    })

    await download()

    expect(scope.renderedWhileOpen).toEqual([false])
  })
})

/** A reader of the board: the rights and the visibility are checked for each request, cached sheet or not. */
const READER = { id: 1, congregationId: 10 }

describe('the dynamic document PDF cache', () => {
  const plan = {
    groups: [{ kindId: 10, name: 'Convention', entries: [{ id: 1, title: 'Congrès', when: ['lundi'], fields: [] }] }],
    text: [],
  }

  /** The loader as a reader with the given account, in the given timezone; each test sets the document's mocks. */
  function request({
    reader = READER,
    timezone = 'Pacific/Noumea',
    headers = {},
  }: {
    reader?: typeof READER
    timezone?: string
    headers?: Record<string, string>
  } = {}) {
    const readerContext = {
      get: (key: symbol) => {
        if (key === permissionsContext) return new Set()
        if (key === congregationContext) return { displayName: 'Assemblée de Lyon', timezone }
        return reader
      },
    }
    return loader({
      request: new Request('http://localhost/board/dynamic/5/pdf', { headers }),
      context: readerContext,
      params: { dynamicId: '5' },
    } as never)
  }

  /** Production answers from the cache; the tests below run as production, the others as the test runner. */
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production')
    clearDynamicPdfCache()
    // A once-only render left unused by an earlier test must not reach this one.
    renderPdfResponse.mockReset()
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.EventsList, 'Évènements'))
    getDynamicDocumentData.mockResolvedValue({ type: DynamicType.EventsList, plan })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    clearDynamicPdfCache()
  })

  it('answers the same sheet again from the cache, without laying it out or rendering it', async () => {
    const first = await request()
    expect(first.status).toBe(200)

    renderPdfResponse.mockImplementationOnce(() => {
      throw new Error('rendered again')
    })
    const second = await request()

    expect(second.status).toBe(200)
    expect(await second.text()).toBe('%PDF')
    expect(second.headers.get('Cache-Control')).toBe('private, no-store')
    expect(second.headers.get('ETag')).toBeNull()
  })

  it('refuses a reader the board refuses, even when the sheet is cached', async () => {
    await request()
    requirePermission.mockImplementationOnce(() => {
      throw new Response(null, { status: 403 })
    })

    await expect(request()).rejects.toMatchObject({ status: 403 })
  })

  it('does not serve the cached sheet to a reader whose section the query does not surface', async () => {
    await request()
    settingsFindFirst.mockResolvedValueOnce(null)

    await expect(request()).rejects.toMatchObject({ status: 302 })
  })

  it('renders again when the title changes', async () => {
    await request()
    settingsFindFirst.mockResolvedValue(documentSettings(DynamicType.EventsList, 'Autres évènements'))

    expect(await (await request()).text()).toBe('%PDF')
    expect(renderPdfResponse).toHaveBeenCalledTimes(2)
  })

  it('renders again when the data changes', async () => {
    await request()
    getDynamicDocumentData.mockResolvedValue({
      type: DynamicType.EventsList,
      plan: {
        groups: [
          { kindId: 10, name: 'Convention', entries: [{ id: 2, title: 'Assemblée', when: ['mardi'], fields: [] }] },
        ],
        text: [],
      },
    })
    renderPdfResponse.mockImplementationOnce(() => new Response('%PDF changed', { status: 200 }))

    expect(await (await request()).text()).toBe('%PDF changed')
  })

  it('renders again in another language, and again on another day', async () => {
    const { getLocale, overwriteGetLocale } = await import('~/i18n/paraglide/runtime')
    const previous = getLocale()
    try {
      await request()
      overwriteGetLocale(() => 'en')
      renderPdfResponse.mockImplementationOnce(() => new Response('%PDF english', { status: 200 }))
      expect(await (await request()).text()).toBe('%PDF english')
    } finally {
      overwriteGetLocale(() => previous)
    }

    vi.setSystemTime(new Date('2026-10-16T12:00:00Z'))
    renderPdfResponse.mockImplementationOnce(() => new Response('%PDF tomorrow', { status: 200 }))
    expect(await (await request()).text()).toBe('%PDF tomorrow')
  })

  it('renders again in another timezone', async () => {
    await request()
    renderPdfResponse.mockImplementationOnce(() => new Response('%PDF paris', { status: 200 }))

    expect(await (await request({ timezone: 'Europe/Paris' })).text()).toBe('%PDF paris')
  })

  it('renders every time outside production, so a layout change shows at once', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    await request()
    renderPdfResponse.mockImplementationOnce(() => new Response('%PDF edited', { status: 200 }))

    expect(await (await request()).text()).toBe('%PDF edited')
  })
})
