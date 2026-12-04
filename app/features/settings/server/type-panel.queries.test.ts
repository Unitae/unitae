import { beforeEach, describe, expect, it, vi } from 'vitest'

// What a meeting type's side panel reads (6b-2b): its own fields, the templates it uses and those it may
// come to use (one programme, any duties templates).

vi.mock('~/features/events/index.server', () => ({
  kindFieldsOf: vi.fn(async () => []),
  audienceOf: vi.fn(async () => null),
  audienceChoices: vi.fn(async () => ({ groups: [], roles: [], people: [] })),
}))
vi.mock('~/features/settings/server/template-page.queries', () => ({ getTemplatePage: vi.fn() }))

const { kindFieldsOf, audienceOf } = await import('~/features/events/index.server')
const { getTemplatePage } = await import('~/features/settings/server/template-page.queries')
const { getTypePanel } = await import('./type-panel.queries')

const listed = (id: number, kind: 'programme' | 'duty', kinds: string[] = []) => ({
  id,
  name: `Modèle ${id}`,
  key: null,
  kind,
  items: 2,
  responsibleRole: null,
  kinds: kinds.map((name, index) => ({ id: index + 1, name })),
  schedules: 0,
  rooms: 1,
})

const page = (key: string, used: ReturnType<typeof listed>[], all: ReturnType<typeof listed>[]) => ({
  template: {
    id: 4,
    key,
    name: 'Réunion de semaine',
    color: '#0b6e75',
    attendanceKind: 'midweek',
    parts: [{ id: 1 }],
  },
  eventCount: 3,
  scheduleTemplates: used,
  allScheduleTemplates: all,
  roles: [],
})

beforeEach(() => {
  vi.resetAllMocks()
})

const DIGIT = /\d/

describe('getTypePanel', () => {
  it('reads the type’s own fields and offers the templates of the sort it lacks, naming who uses them', async () => {
    const programme = listed(9, 'programme', ['Réunion de semaine'])
    const duty = listed(7, 'duty', ['Mémorial'])
    vi.mocked(getTemplatePage).mockResolvedValue(
      page('midweek-meeting', [programme], [programme, duty, listed(8, 'programme')]) as never,
    )

    const panel = await getTypePanel({} as never, 4, 1)

    expect(Object.keys(panel?.template ?? {}).sort()).toEqual(
      ['attendanceKind', 'color', 'durationDays', 'key', 'name', 'responsibleRoleId', 'wholeDays'].sort(),
    )
    expect(panel).toMatchObject({ id: 4, eventCount: 3, builtIn: false })
    expect(panel?.schedules.map(each => each.id)).toEqual([9])
    expect(panel?.candidates?.map(each => [each.id, each.suggestedBy])).toEqual([[7, 'Mémorial']])
  })

  // A second unnamed duties template would be refused: shown greyed, with why (user, 2026-11-27).
  it('greys an unnamed duties template beside the unnamed one it uses, not a named one', async () => {
    const used = [listed(9, 'programme'), { ...listed(7, 'duty'), name: null, key: 'services' }]
    const all = [...used, { ...listed(6, 'duty'), name: null, key: 'services' }, listed(5, 'duty')]
    // Unnamed: no name, a key (as the per-type templates the seed made).
    vi.mocked(getTemplatePage).mockResolvedValue(page('midweek-meeting', used as never, all as never) as never)
    const candidates = (await getTypePanel({} as never, 4, 1))?.candidates ?? []
    expect(candidates.map(each => [each.id, 'unavailable' in each ? each.unavailable : null])).toEqual([
      [6, 'unnamed'],
      [5, null],
    ])
  })

  // One programme at most, every duties template once (user, 2026-11-27).
  it('offers the duties templates it does not use, and no programme once it uses one', async () => {
    const used = [listed(9, 'programme'), listed(7, 'duty')]
    const all = [...used, listed(8, 'programme'), listed(6, 'duty')]
    vi.mocked(getTemplatePage).mockResolvedValue(page('midweek-meeting', used, all) as never)
    expect((await getTypePanel({} as never, 4, 1))?.candidates?.map(each => each.id)).toEqual([6])
  })

  it('says a built-in type is one, and answers null for a type it cannot read', async () => {
    vi.mocked(getTemplatePage).mockResolvedValueOnce(page('freeform', [], []) as never)
    expect(await getTypePanel({} as never, 4, 1)).toMatchObject({ builtIn: true })

    vi.mocked(getTemplatePage).mockResolvedValueOnce(null)
    expect(await getTypePanel({} as never, 5, 1)).toBeNull()
  })

  // Its questions (D15, D59, D60), none for a built-in type.
  it('reads the type’s questions, and none for the built-in type', async () => {
    const lieu = { id: 1, name: 'Lieu', type: 'text' as const, options: [], showOnDocuments: true }
    vi.mocked(kindFieldsOf).mockResolvedValueOnce([lieu])
    vi.mocked(getTemplatePage).mockResolvedValueOnce(page('midweek-meeting', [], []) as never)
    expect((await getTypePanel({} as never, 4, 1))?.fields).toEqual([lieu])
    vi.mocked(getTemplatePage).mockResolvedValueOnce(page('freeform', [], []) as never)
    expect((await getTypePanel({} as never, 4, 1))?.fields).toEqual([])
  })

  // The type's panel lists its schedules by name and sort alone: their responsible and contents are « Modèles de
  // planning »'s (user, 2026-11-30).
  it('names each schedule template by its title and sort, never its responsible, parts or rooms', async () => {
    const programme = listed(9, 'programme', ['Réunion de semaine'])
    const duty = listed(7, 'duty', ['Mémorial'])
    vi.mocked(getTemplatePage).mockResolvedValueOnce(
      page('midweek-meeting', [programme], [programme, duty, listed(8, 'programme')]) as never,
    )
    const panel = await getTypePanel({} as never, 4, 1)
    for (const row of [...(panel?.schedules ?? []), ...(panel?.candidates ?? [])]) {
      expect(row).not.toHaveProperty('responsible')
      expect(row.detail).not.toMatch(DIGIT)
    }
  })

  // A stored responsible the list no longer offers shows as it is, so a save keeps it (D54).
  it('names a stored responsible the list does not offer, and none for one it offers', async () => {
    const stored = { ...page('midweek-meeting', [], []), roles: [{ id: 6, label: 'Prédication' }] }
    const findFirst = vi.fn().mockResolvedValue({ id: 9, key: 'brother', name: null, isBuiltIn: true })
    const db = { role: { findFirst } } as never
    vi.mocked(getTemplatePage).mockResolvedValueOnce({
      ...stored,
      template: { ...stored.template, responsibleRoleId: 9 },
    } as never)
    expect((await getTypePanel(db, 4, 1))?.storedRole).toMatchObject({ id: 9 })
    vi.mocked(getTemplatePage).mockResolvedValueOnce({
      ...stored,
      template: { ...stored.template, responsibleRoleId: 6 },
    } as never)
    expect((await getTypePanel(db, 4, 1))?.storedRole).toBeNull()
    expect(findFirst).toHaveBeenCalledTimes(1)
  })

  // D59: a duties template says whether its duties are filled in the event form; a programme has its own page (D38).
  it('says of each duties template it uses whether it is in the form, and nothing of the programme', async () => {
    const used = [
      { ...listed(9, 'programme'), inForm: false },
      { ...listed(7, 'duty'), inForm: true },
    ]
    vi.mocked(getTemplatePage).mockResolvedValueOnce(page('midweek-meeting', used as never, used as never) as never)
    const panel = await getTypePanel({} as never, 4, 1)
    expect(panel?.schedules.map(row => [row.id, 'inForm' in row ? row.inForm : 'none'])).toEqual([
      [9, 'none'],
      [7, true],
    ])
  })

  // « Pour qui » by default for its new events (D81): what it holds, or everyone; a built-in type has none.
  it('reads who its new events are for, everyone when nothing is set, and nothing for the built-in type', async () => {
    const some = { restricted: true, groups: [2], roles: [], members: [] }
    vi.mocked(getTemplatePage).mockResolvedValue(page('custom-1', [], []) as never)
    vi.mocked(audienceOf).mockResolvedValueOnce(some)
    expect((await getTypePanel({} as never, 4, 1))?.audience?.value).toEqual(some)
    expect((await getTypePanel({} as never, 4, 1))?.audience?.value).toEqual({
      restricted: false,
      groups: [],
      roles: [],
      members: [],
    })
    vi.mocked(getTemplatePage).mockResolvedValue(page('freeform', [], []) as never)
    expect((await getTypePanel({} as never, 4, 1))?.audience).toBeNull()
  })
})
