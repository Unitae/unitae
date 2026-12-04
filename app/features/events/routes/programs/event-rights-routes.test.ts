import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as m from '~/i18n/paraglide/messages'

// Each event-level route asks its own rule (plan §10, D28, D43, D50): deleting asks canDeleteEvent and the bulk delete
// 'delete'; publishing and unpublishing go through publishEvent / unpublishEvent, which decide schedule by schedule and
// refuse whoever may publish none of the event, and the bulk routes report events refused that way. The rules are
// faked to give different answers (their integration tests own them), so a route asking the wrong one fails here.
// What each route does once allowed is faked too, and recorded.

const { state } = vi.hoisted(() => ({
  state: {
    /** What each fake rule answers. */
    answers: { change: false, delete: false, publish: false, schedule: false, structure: false },
    /** The notices each route fired after commit: which kind, for which event. */
    notices: [] as string[],
    /** What renaming a schedule answers once allowed. */
    renamed: true,
    /** What changing the kind answers once allowed: changed, or a refusal of the domain. */
    kindReason: null as null | 'kind-held' | 'not-suggested' | 'stale',
    /** What adding a schedule answers once allowed: added, or a refusal of the domain. */
    addReason: null as null | 'kind-held' | 'awaiting-programme',
    /** What « Tout publier » returns beyond the defaults, for the messages it leads to. */
    publishOutcome: {} as Record<string, unknown>,
    /** What « Tout retirer » returns beyond the defaults. */
    unpublishOutcome: {} as Record<string, unknown>,
    /** The rights 'filterEventsByRight' keeps every id for. */
    bulk: [] as ('publish' | 'delete')[],
    done: [] as string[],
    flashed: [] as string[],
    /** What a bulk route handed the bulk service as announced (D42). */
    announced: undefined as unknown,
    /** The drafts the bulk service says it left to others. */
    held: 0,
  },
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  // The notices' savepoints (dispatchAssignmentDiffs makes one per notice): nothing to do here.
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) =>
    fn({ $executeRawUnsafe: () => Promise.resolve(0) }),
}))

vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: (kind: string, text: string) => state.flashed.push(`${kind}:${text}`) }),
  commitSession: () => Promise.resolve(''),
}))

vi.mock('~/features/events/server/programme-event.queries', () => ({
  findProgrammeEvent: () => Promise.resolve({ id: 40, templateId: 3, name: 'Réunion', status: 'draft' }),
}))

const publishedEvent = { id: 40, name: 'Réunion', startDate: new Date(2027, 2, 3), templateId: 3 }

vi.mock('~/features/events/server/event-publishing.server', () => ({
  publishEvent: () => {
    if (!state.answers.publish) return Promise.resolve({ refused: true })
    state.done.push('release')
    return Promise.resolve({
      event: publishedEvent,
      changed: true,
      published: [],
      blocked: [],
      skipped: 0,
      notifyTargets: [],
      ...state.publishOutcome,
    })
  },
  publishEventSchedule: () => {
    if (!state.answers.publish) return Promise.resolve({ refused: true })
    state.done.push('schedule-publish')
    return Promise.resolve({ event: publishedEvent, result: { schedule: { id: 7 }, changed: true, notifyTargets: [] } })
  },
  unpublishEventSchedule: () => {
    if (!state.answers.publish) return Promise.resolve({ refused: true })
    state.done.push('schedule-unpublish')
    return Promise.resolve({ event: publishedEvent, result: { schedule: { id: 7 }, changed: true } })
  },
  unpublishEvent: () => {
    if (!state.answers.publish) return Promise.resolve({ refused: true })
    state.done.push('unrelease')
    return Promise.resolve({ changed: true, withdrawn: [], skipped: 0, ...state.unpublishOutcome })
  },
}))

// The events that are for them: every one but 99.
vi.mock('~/features/events/server/event-visibility.server', () => ({
  eventViewerOf: () => Promise.resolve({ prepares: false }),
  seenEventIds: (_db: unknown, _viewer: unknown, ids: number[]) => Promise.resolve(ids.filter(id => id !== 99)),
}))

vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canChangeEvent: () => Promise.resolve(state.answers.change),
  canFillSchedule: () => Promise.resolve(state.answers.schedule),
  canDeleteEvent: () => Promise.resolve(state.answers.delete),
  canPublishEvent: () => Promise.resolve(state.answers.publish),
  // Bulk publishing opens to a schedule template's responsible (D54).
  mayPublishInBulk: () => Promise.resolve(true),
  filterEventsByRight: (
    _db: unknown,
    _can: unknown,
    ids: number[],
    _user: number,
    _cong: number,
    right: 'publish' | 'delete',
  ) => Promise.resolve(state.bulk.includes(right) ? ids : []),
}))

// « Salles de cette réunion »: renaming and removing a room record what they did; a removal frees Marc on a part.
vi.mock('~/features/events/server/meeting-rooms.server', () => ({
  renameMeetingRoom: (_db: unknown, ref: { roomId: number }, name: string) => {
    state.done.push(`room-rename:${ref.roomId}:${name}`)
    return Promise.resolve({ outcome: name.trim() === 'Salle B' ? 'taken' : 'renamed' })
  },
  removeMeetingRoom: (_db: unknown, ref: { roomId: number }) => {
    state.done.push(`room-remove:${ref.roomId}`)
    const freed = [{ itemId: 9, name: '1re partie', rooms: [{ roomId: ref.roomId, previousAssigneeId: 5 }] }]
    return Promise.resolve({ outcome: 'removed', freed })
  },
}))
vi.mock('~/features/events/server/notify-assignment.server', () => ({
  notifyFreedRooms: (_db: unknown, _context: unknown, freed: { name: string }) => {
    state.notices.push(`freed:${freed.name}`)
    return Promise.resolve()
  },
}))

vi.mock('~/features/events/server/events-auth.server', () => ({ canManageAnyProgram: () => Promise.resolve(true) }))

vi.mock('~/features/events/server/delete-events.server', () => ({
  deleteEvent: () => {
    state.done.push('delete')
    return Promise.resolve({ kept: false })
  },
  bulkDeleteEvents: (_db: unknown, ids: number[]) => {
    state.done.push(`bulk-delete:${ids.length}`)
    return Promise.resolve({ count: ids.length, emptied: 0 })
  },
}))

vi.mock('~/features/events/server/event-status.server', () => ({
  fireReleaseNotifications: () => Promise.resolve(),
  fireCancellationNotifications: (event: { id: number }, targets: unknown[]) => {
    state.notices.push(`cancelled:${event.id}:${targets.length}`)
    return Promise.resolve()
  },
}))

// Changing the kind asks its rights in the service, faked through `answers.schedule`; what it was sent is recorded.
vi.mock('~/features/events/server/event-kind-change.server', () => ({
  changeEventKind: (_db: unknown, _can: unknown, _user: number, eventId: number, change: Record<string, unknown>) => {
    if (!state.answers.schedule) return Promise.resolve({ refused: true })
    if (state.kindReason) return Promise.resolve({ reason: state.kindReason })
    state.done.push(`change-kind:${eventId}:${JSON.stringify(change)}`)
    return Promise.resolve({ event: publishedEvent, notifyTargets: [{ memberId: 5 }] })
  },
}))

// Adding a schedule asks canAddSchedule, faked through `answers.schedule`; the event and the source are recorded.
vi.mock('~/features/events/server/schedule-add.server', () => ({
  addEventSchedule: (_db: unknown, _can: unknown, _user: number, eventId: number, source: Record<string, unknown>) => {
    if (!state.answers.schedule) return Promise.resolve({ refused: true })
    if (state.addReason) return Promise.resolve({ reason: state.addReason })
    state.done.push(`schedule-add:${eventId}:${JSON.stringify(source)}`)
    return Promise.resolve({ schedule: { id: 9, eventId, kind: 'duty' } })
  },
}))

// Renaming and deleting one schedule ask canChangeSchedule, faked through `answers.schedule`.
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  // Changing a schedule's structure (its rooms): « Gérer » or its template's responsible, faked through
  // `answers.structure`.
  canChangeSchedule: () => Promise.resolve(state.answers.structure),
  renameEventSchedule: (_db: unknown, _can: unknown, _user: number, _event: number, _id: number, name: string) => {
    if (!state.answers.schedule) return Promise.resolve({ refused: true })
    state.done.push(`schedule-rename:${name}`)
    return Promise.resolve({ result: { schedule: { id: 7 }, changed: state.renamed } })
  },
  deleteEventSchedule: () => {
    if (!state.answers.schedule) return Promise.resolve({ refused: true })
    state.done.push('schedule-delete')
    return Promise.resolve({
      event: publishedEvent,
      result: { schedule: { id: 7 }, notifyTargets: [{ memberId: 5 }, { memberId: 6 }] },
    })
  },
}))

// The bulk routes publish or withdraw each event as « Tout publier » / « Tout retirer »; refused when the bulk rule
// does not keep 'publish' for this test.
// Each kept event counts one schedule published or withdrawn, and the announcement given is recorded.
vi.mock('~/features/events/server/event-status-bulk.server', () => ({
  bulkReleaseEvents: (
    ids: number[],
    _can: unknown,
    _actor: number,
    _cid: number,
    _ctx: unknown,
    announced: unknown,
  ) => {
    const kept = state.bulk.includes('publish')
    if (kept) state.done.push(`bulk-release:${ids.length}`)
    state.announced = announced
    return Promise.resolve({
      released: kept ? ids : [],
      blocked: [],
      awaiting: [],
      refused: kept ? [] : ids,
      notFound: [],
      failed: [],
      heldSchedules: state.held,
      conflictedSchedules: 0,
      publishedSchedules: kept ? ids.length : 0,
      wholeEvents: 0,
    })
  },
  bulkUnreleaseEvents: (ids: number[], _can: unknown, _actor: number, _cid: number, announced: unknown) => {
    const kept = state.bulk.includes('publish')
    if (kept) state.done.push(`bulk-unrelease:${ids.length}`)
    state.announced = announced
    return Promise.resolve({
      unreleased: kept ? ids : [],
      refused: kept ? [] : ids,
      notFound: [],
      failed: [],
      heldSchedules: 0,
      withdrawnSchedules: kept ? ids.length : 0,
      wholeEvents: 0,
    })
  },
}))

const { respond, routeContext } = await import('~/tests/helpers/route-action')
const deleteRoute = await import('./events/delete')
const releaseRoute = await import('./events/release')
const unreleaseRoute = await import('./events/unrelease')
const bulkDelete = await import('./bulk-delete')
const bulkRelease = await import('./bulk-release')
const bulkUnrelease = await import('./bulk-unrelease')
const schedulePublish = await import('./events/schedule-publish')
const scheduleUnpublish = await import('./events/schedule-unpublish')
const scheduleRename = await import('./events/schedule-rename')
const scheduleRooms = await import('./events/schedule-rooms')
const scheduleDelete = await import('./events/schedule-delete')
const scheduleAdd = await import('./events/schedule-add')
const changeKind = await import('./events/change-kind')

type Action = (args: never) => Promise<unknown>

const ERROR_FLASH = /^error:/

function post(action: Action, url: string, body?: unknown) {
  return action({
    request: new Request(`https://unitae.example.test${url}`, {
      method: 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    }),
    params: { eventId: '40', scheduleId: '7' },
    context: routeContext([]),
  } as never)
}

function postForm(action: Action, url: string, fields: Record<string, string>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  return action({
    request: new Request(`https://unitae.example.test${url}`, { method: 'POST', body }),
    params: { eventId: '40', scheduleId: '7' },
    context: routeContext([]),
  } as never)
}

beforeEach(() => {
  state.answers = { change: false, delete: false, publish: false, schedule: false, structure: false }
  state.notices = []
  state.renamed = true
  state.addReason = null
  state.kindReason = null
  state.bulk = []
  state.publishOutcome = {}
  state.unpublishOutcome = {}
  state.done = []
  state.flashed = []
})

describe('deleting an event asks canDeleteEvent alone', () => {
  it('deletes for whoever it allows, even refused the other rules', async () => {
    state.answers.delete = true
    await respond(() => post(deleteRoute.action as Action, '/programs/events/40/delete'))
    expect(state.done).toEqual(['delete'])
  })

  it('refuses whoever it refuses, even allowed to change and publish the event', async () => {
    state.answers = { change: true, delete: false, publish: true, schedule: false, structure: false }
    const response = await respond(() => post(deleteRoute.action as Action, '/programs/events/40/delete'))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe.each([
  { name: 'publishing', action: releaseRoute.action as Action, url: '/programs/events/40/release', did: 'release' },
  {
    name: 'unpublishing',
    action: unreleaseRoute.action as Action,
    url: '/programs/events/40/unrelease',
    did: 'unrelease',
  },
])('$name an event goes by the schedules the person may publish', ({ action, url, did }) => {
  it('goes through for whoever may publish some of its schedules', async () => {
    state.answers.publish = true
    await post(action, url)
    expect(state.done).toEqual([did])
  })

  it('refuses whoever may publish none of them, even allowed to change and delete the event', async () => {
    state.answers = { change: true, delete: true, publish: false, schedule: false, structure: false }
    const response = await respond(() => post(action, url))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe('« Tout publier » says what stayed a draft, schedule by schedule', () => {
  const conflict = (kind: string) => ({
    schedule: { id: 1, kind },
    reason: 'conflicts',
    error: 'Impossible : cet évènement…',
  })

  it('reports the duties published and the programme its conflicts held back, never the event’s refusal', async () => {
    state.answers.publish = true
    state.publishOutcome = { blocked: [conflict('programme')] }
    await post(releaseRoute.action as Action, '/programs/events/40/release')
    expect(state.flashed).toEqual([
      `success:${m.programs_release_success()}`,
      `error:${m.programs_schedules_conflicted({ count: 1 })}`,
    ])
  })

  it('counts two held schedules once, and refuses when nothing was published', async () => {
    state.answers.publish = true
    state.publishOutcome = { changed: false, blocked: [conflict('programme'), conflict('duty')] }
    const response = await post(releaseRoute.action as Action, '/programs/events/40/release')
    expect(response).toMatchObject({ data: { ok: false } })
    expect(state.flashed).toEqual([`error:${m.programs_schedules_conflicted({ count: 2 })}`])
  })

  const empty = (kind: string) => ({
    schedule: { id: 2, kind },
    reason: 'empty',
    error: 'Impossible : ce planning est vide.',
  })

  it('publishes the programme and says the empty duties stayed a draft', async () => {
    state.answers.publish = true
    state.publishOutcome = { blocked: [empty('duty')] }
    await post(releaseRoute.action as Action, '/programs/events/40/release')
    expect(state.flashed).toEqual([
      `success:${m.programs_release_success()}`,
      `error:${m.programs_schedules_empty({ count: 1 })}`,
    ])
  })

  it('never says « publié » when every schedule left was empty', async () => {
    state.answers.publish = true
    state.publishOutcome = { changed: false, blocked: [empty('programme'), empty('duty')] }
    const response = await post(releaseRoute.action as Action, '/programs/events/40/release')
    expect(response).toMatchObject({ data: { ok: false } })
    expect(state.flashed).toEqual([`error:${m.programs_schedules_empty({ count: 2 })}`])
  })
})

describe('« Tout retirer » with another schedule left published', () => {
  it('says the reader’s schedule went back to draft, never the event, which stays published (D51)', async () => {
    state.answers.publish = true
    state.unpublishOutcome = { skipped: 1 }
    await post(unreleaseRoute.action as Action, '/programs/events/40/unrelease')
    expect(state.flashed).toEqual([
      `success:${m.programs_schedule_unpublish_success()}`,
      `error:${m.programs_schedules_withdraw_skipped({ count: 1 })}`,
    ])
  })
})

describe.each([
  { name: 'publishing', action: schedulePublish.action as Action, did: 'schedule-publish' },
  { name: 'withdrawing', action: scheduleUnpublish.action as Action, did: 'schedule-unpublish' },
])('$name one schedule asks its own right', ({ action, did }) => {
  it('goes through for whoever may publish it', async () => {
    state.answers.publish = true
    await post(action, '/programs/events/40/schedules/7/publish')
    expect(state.done).toEqual([did])
  })

  it('refuses whoever may not, even allowed to change and delete the event', async () => {
    state.answers = { change: true, delete: true, publish: false, schedule: false, structure: false }
    const response = await respond(() => post(action, '/programs/events/40/schedules/7/publish'))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe('deleting one schedule', () => {
  it('tells its assignees « Attribution annulée » once it is gone, for whoever may change it', async () => {
    state.answers.schedule = true
    await post(scheduleDelete.action as Action, '/programs/events/40/schedules/7/delete')
    expect(state.done).toEqual(['schedule-delete'])
    expect(state.notices).toEqual(['cancelled:40:2'])
    expect(state.flashed).toEqual([`success:${m.programs_schedule_deleted()}`])
  })

  it('refuses whoever may not, even allowed to change, delete and publish the event, and tells nobody', async () => {
    state.answers = { change: true, delete: true, publish: true, schedule: false, structure: false }
    const response = await respond(() =>
      post(scheduleDelete.action as Action, '/programs/events/40/schedules/7/delete'),
    )
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
    expect(state.notices).toEqual([])
  })
})

describe('renaming one schedule', () => {
  const rename = (name: string) =>
    postForm(scheduleRename.action as Action, '/programs/events/40/schedules/7/rename', { name })

  it('renames for whoever may change it, the name trimmed, and says so', async () => {
    state.answers.schedule = true
    await rename('  Accueil  ')
    expect(state.done).toEqual(['schedule-rename:Accueil'])
    expect(state.flashed).toEqual([`success:${m.programs_schedule_renamed()}`])
  })

  it('says nothing when the name was already its own', async () => {
    state.answers.schedule = true
    state.renamed = false
    await rename('Accueil')
    expect(state.flashed).toEqual([])
  })

  it('answers a name of spaces with its error, asking nothing', async () => {
    state.answers.schedule = true
    const response = (await rename('   ')) as { data: unknown; init: { status: number } }
    expect(response.init.status).toBe(400)
    expect(response.data).toEqual({ ok: false, error: m.programs_schedule_name_invalid() })
    expect(state.done).toEqual([])
  })

  it('refuses whoever may not', async () => {
    const response = await respond(() => rename('Accueil'))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe('a meeting’s rooms', () => {
  const rooms = (fields: Record<string, string>) =>
    postForm(scheduleRooms.action as Action, '/programs/events/40/schedules/7/rooms', fields)

  it('renames a room for whoever may change and fill the programme, and says so', async () => {
    state.answers.structure = true
    state.answers.schedule = true
    await rooms({ intent: 'rename-room', roomId: '52', name: 'Salle 2' })
    expect(state.done).toEqual(['room-rename:52:Salle 2'])
    expect(state.flashed).toEqual([`success:${m.programs_rooms_renamed()}`])
  })

  it('answers a name another room has with its error', async () => {
    state.answers.structure = true
    state.answers.schedule = true
    const response = (await rooms({ intent: 'rename-room', roomId: '52', name: 'Salle B' })) as {
      data: unknown
      init: { status: number }
    }
    expect(response.init.status).toBe(400)
    expect(response.data).toEqual({ ok: false, error: m.programs_rooms_name_taken() })
  })

  it('removes a room and tells who it freed', async () => {
    state.answers.structure = true
    state.answers.schedule = true
    await rooms({ intent: 'remove-room', roomId: '52' })
    expect(state.done).toEqual(['room-remove:52'])
    expect(state.notices).toEqual(['freed:1re partie'])
    expect(state.flashed).toEqual([`success:${m.programs_rooms_removed()}`])
  })

  // As « Modifier le planning » (#703 review): assigning parts alone never changes a meeting's rooms.
  it('refuses whoever fills the programme but may not change it, whatever the event right', async () => {
    state.answers.schedule = true
    state.answers.change = true
    const response = await respond(() => rooms({ intent: 'remove-room', roomId: '52' }))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })

  // D54: the programme's structure is its template's responsible's, never the event's (its kind's responsible).
  it('takes a room change from whoever may change the programme, without the event right', async () => {
    state.answers.structure = true
    state.answers.schedule = true
    await rooms({ intent: 'rename-room', roomId: '52', name: 'Salle 2' })
    expect(state.done).toEqual(['room-rename:52:Salle 2'])
  })

  it('refuses whoever may not fill the programme, doing nothing', async () => {
    const response = await respond(() => rooms({ intent: 'remove-room', roomId: '52' }))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe('adding a schedule', () => {
  const add = (fields: Record<string, string>) =>
    postForm(scheduleAdd.action as Action, '/programs/events/40/schedules/add', fields)

  it('adds for whoever may, from a template or empty, on the event of the address', async () => {
    state.answers.schedule = true
    await add({ scheduleTemplateId: '12' })
    await add({ name: ' Repas ', kind: 'duty' })
    expect(state.done).toEqual([
      'schedule-add:40:{"scheduleTemplateId":12}',
      'schedule-add:40:{"name":"Repas","kind":"duty"}',
    ])
    expect(state.flashed).toEqual([`success:${m.programs_schedule_added()}`, `success:${m.programs_schedule_added()}`])
  })

  it('says why the domain refused, staying on the page', async () => {
    state.answers.schedule = true
    state.addReason = 'awaiting-programme'
    await add({ name: 'Repas', kind: 'duty' })
    state.addReason = 'kind-held'
    await add({ scheduleTemplateId: '12' })
    expect(state.flashed).toEqual([
      `error:${m.programs_schedule_add_awaiting()}`,
      `error:${m.programs_schedule_add_kind_held()}`,
    ])
  })

  it('answers a blank name with its error, asking nothing', async () => {
    state.answers.schedule = true
    const response = (await add({ name: '  ', kind: 'duty' })) as { data: unknown; init: { status: number } }
    expect(response.init.status).toBe(400)
    expect(response.data).toEqual({ ok: false, error: m.programs_schedule_name_invalid() })
    expect(state.done).toEqual([])
  })

  it('refuses whoever may not', async () => {
    const response = await respond(() => add({ scheduleTemplateId: '12' }))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.done).toEqual([])
  })
})

describe('changing the kind', () => {
  const change = (entries: [string, string][]) => {
    const body = new FormData()
    for (const [key, value] of entries) body.append(key, value)
    return (changeKind.action as Action)({
      request: new Request('https://unitae.example.test/programs/events/40/change-kind', { method: 'POST', body }),
      params: { eventId: '40' },
      context: routeContext([]),
    } as never)
  }
  const sent: [string, string][] = [
    ['kindId', '4'],
    ['keep', '2'],
    ['remove', '1'],
    ['add', '7'],
  ]

  it('changes it as the dialog sent, on the event of the address, and tells the removed schedule’s assignees', async () => {
    state.answers.schedule = true
    await change(sent)
    expect(state.done).toEqual(['change-kind:40:{"kindId":4,"keep":[2],"remove":[1],"add":[7]}'])
    expect(state.notices).toEqual(['cancelled:40:1'])
    expect(state.flashed).toEqual([`success:${m.programs_kind_change_done()}`])
  })

  it('says why it was refused, staying on the page, and tells nobody', async () => {
    state.answers.schedule = true
    state.kindReason = 'stale'
    expect(await change(sent)).toMatchObject({ data: { ok: false } })
    state.answers.schedule = false
    expect(await change(sent)).toMatchObject({ data: { ok: false } })
    expect(state.flashed).toEqual([
      `error:${m.programs_kind_change_stale()}`,
      `error:${m.programs_kind_change_refused()}`,
    ])
    expect(state.notices).toEqual([])
  })

  it('answers a form without a kind with a 400, asking nothing', async () => {
    state.answers.schedule = true
    const response = (await change([['keep', '2']])) as { init: { status: number } }
    expect(response.init.status).toBe(400)
    expect(state.done).toEqual([])
  })
})

describe('the bulk routes ask their own right', () => {
  it('deletes what the delete rule keeps, and says so when it keeps nothing', async () => {
    state.bulk = ['delete']
    await post(bulkDelete.action as Action, '/programs/bulk-delete', { ids: [40, 41] })
    expect(state.done).toEqual(['bulk-delete:2'])

    state.bulk = ['publish']
    state.done = []
    state.flashed = []
    const refused = await post(bulkDelete.action as Action, '/programs/bulk-delete', { ids: [40, 41] })
    expect(state.done).toEqual([])
    expect(refused).toMatchObject({ data: { ok: false } })
    expect(state.flashed).toHaveLength(1)
    expect(state.flashed[0]).toMatch(ERROR_FLASH)
  })

  it.each([
    { name: 'publishes', action: bulkRelease.action as Action, url: '/programs/bulk-release', did: 'bulk-release:2' },
    {
      name: 'unpublishes',
      action: bulkUnrelease.action as Action,
      url: '/programs/bulk-unrelease',
      did: 'bulk-unrelease:2',
    },
  ])('$name what the publish rule keeps, never what the delete rule keeps', async ({ action, url, did }) => {
    state.bulk = ['publish']
    await post(action, url, { ids: [40, 41] })
    expect(state.done).toEqual([did])

    // One that is not for them is, to them, not found (D35).
    state.done = []
    state.flashed = []
    await post(action, url, { ids: [40, 41, 99] })
    expect(state.done).toEqual([did])
    expect(state.flashed).toContainEqual(expect.stringContaining(m.programs_bulk_not_found({ count: 1 })))

    state.bulk = ['delete']
    state.done = []
    state.flashed = []
    await post(action, url, { ids: [40, 41] })
    expect(state.done).toEqual([])
    expect(state.flashed[0]).toMatch(ERROR_FLASH)
  })

  // The list's confirmation (D42): what it announced reaches the service, and the toast speaks of schedules.
  it('hands the service what the confirmation announced, and says how many schedules published', async () => {
    state.bulk = ['publish']
    state.done = []
    state.flashed = []
    await post(bulkRelease.action as Action, '/programs/bulk-release', {
      ids: [40, 41],
      announced: { scheduleIds: [7, 8], wholeIds: [] },
    })
    expect(state.announced).toEqual({ scheduleIds: new Set([7, 8]), wholeIds: new Set() })
    expect(state.flashed).toEqual([`success:${m.programs_bulk_schedules_published({ count: 2 })}`])

    state.flashed = []
    await post(bulkUnrelease.action as Action, '/programs/bulk-unrelease', {
      ids: [40],
      announced: { scheduleIds: [7], wholeIds: [] },
    })
    expect(state.announced).toEqual({ scheduleIds: new Set([7]), wholeIds: new Set() })
    expect(state.flashed).toEqual([`success:${m.programs_bulk_schedules_withdrawn({ count: 1 })}`])
  })

  // The drafts left to others may be ones the reader cannot see (D45): the dialog named those they see, the toast
  // counts none. Without an announcement it says how many, as before.
  it('never counts the drafts left to others after the confirmation, which named those the reader sees', async () => {
    state.bulk = ['publish']
    state.held = 1
    try {
      state.flashed = []
      await post(bulkRelease.action as Action, '/programs/bulk-release', {
        ids: [40],
        announced: { scheduleIds: [7], wholeIds: [] },
      })
      expect(state.flashed).toEqual([`success:${m.programs_bulk_schedules_published({ count: 1 })}`])

      state.flashed = []
      await post(bulkRelease.action as Action, '/programs/bulk-release', { ids: [40] })
      expect(state.flashed).toContainEqual(`error:${m.programs_schedules_skipped({ count: 1 })}`)
    } finally {
      state.held = 0
    }
  })
})
