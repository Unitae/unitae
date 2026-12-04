import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/features/events/server/event-parts.server', () => ({
  addPartAssignment: vi.fn(),
  addServicePartAssignment: vi.fn(),
  deletePartAssignment: vi.fn(),
  deleteServicePartAssignment: vi.fn(),
  updateEvent: vi.fn(),
  updatePartAssignment: vi.fn(),
  updateServicePartAssignment: vi.fn(),
}))

// « Où » on a meeting's part: the rooms the writer is asked for answer who a room it left freed, or refuse.
const meetingRooms = vi.hoisted(() => ({ outcome: { outcome: 'saved', freed: [] } as Record<string, unknown> }))
vi.mock('~/features/events/server/meeting-part-rooms.server', () => ({
  setMeetingPartRooms: () => Promise.resolve(meetingRooms.outcome),
}))

// The kind's questions (D15, D60): the question an answer is refused for and why, or null once saved.
const answers = vi.hoisted(() => ({
  refused: null as { fieldId: number; reason: string } | null,
  saves: 0,
  options: [] as unknown[],
}))
vi.mock('./_event-field-answers.server', () => ({
  saveEventFieldAnswers: (...args: unknown[]) => {
    answers.saves += 1
    answers.options.push(args[5])
    return Promise.resolve(answers.refused)
  },
  fieldRefusalErrors: ({ fieldId, reason }: { fieldId: number; reason: string }) => ({
    [`field-${fieldId}`]: [reason],
  }),
}))

const { handleEditIntent, kindsFilledBy } = await import('./_edit-event-intents.server')
const m = await import('~/i18n/paraglide/messages')
const {
  addServicePartAssignment,
  deletePartAssignment,
  deleteServicePartAssignment,
  updateEvent,
  updatePartAssignment,
  updateServicePartAssignment,
} = await import('~/features/events/server/event-parts.server')

// The savepoint « Modifier la réunion » saves its answers and audience in.
const db = { $executeRawUnsafe: async () => undefined } as unknown as Parameters<typeof handleEditIntent>[2]
const EVENT_ID = 31
const CONGREGATION_ID = 4242
const USER_ID = 7777
// Parts and services: the first item belongs to the event in the URL, the second to another event. The old row the
// first mirrors has its own id, which a form of the previous image posts under the old name (plan T12).
const OWN_ID = 11
const FOREIGN_ID = 22
const OWN_LEGACY_ID = 911

const checks = {
  // The route's check: the item a form names, by its id or its old row's, when it is on this event.
  itemInEvent: async (_kind: 'part' | 'service', { itemId, legacyId }: { itemId?: string; legacyId?: string }) => {
    const id = itemId != null ? Number(itemId) : legacyId === String(OWN_LEGACY_ID) ? OWN_ID : null
    return id === OWN_ID ? id : null
  },
}

function post(fields: Record<string, string>, stored: { allDay?: boolean; counted?: boolean } = {}) {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  // The event as stored: hours unless a case says whole days.
  const event = { allDay: stored.allDay ?? false, counted: stored.counted ?? false }
  return handleEditIntent(
    fields.intent,
    formData,
    db,
    EVENT_ID,
    CONGREGATION_ID,
    USER_ID,
    'Europe/Paris',
    checks,
    event,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  answers.refused = null
  answers.saves = 0
  answers.options = []
})

// The action checked that the caller may edit the event in the URL. The writers find a part or a service by its id
// alone, so an id from another event of the congregation must not ride on that check.
const INTENTS: [string, (id: number) => Record<string, string>][] = [
  ['update-part', id => ({ partItemId: String(id), partName: 'Lecture de la Bible' })],
  ['delete-part', id => ({ partItemId: String(id) })],
  ['update-service', id => ({ serviceItemId: String(id), serviceName: 'Sono' })],
  ['delete-service', id => ({ serviceItemId: String(id) })],
]

// The same intents as a form the previous image rendered posts them during the rollout: the old row's id, old names.
const LEGACY_INTENTS: [string, (id: number) => Record<string, string>, () => unknown][] = [
  [
    'update-part',
    id => ({ partAssignmentId: String(id), partName: 'Lecture de la Bible' }),
    () => updatePartAssignment,
  ],
  ['delete-part', id => ({ partAssignmentId: String(id) }), () => deletePartAssignment],
  [
    'update-service',
    id => ({ serviceAssignmentId: String(id), serviceName: 'Sono' }),
    () => updateServicePartAssignment,
  ],
  ['delete-service', id => ({ serviceAssignmentId: String(id) }), () => deleteServicePartAssignment],
]

describe('handleEditIntent — what a service may go to', () => {
  const boxes = { asksHolders: '1', allowsText: 'on' }
  const holders = { allowsGroup: false, allowsText: true }

  it('is passed on from a form that asks', async () => {
    await post({ intent: 'add-service', serviceName: 'Sono', ...boxes })
    expect(vi.mocked(addServicePartAssignment).mock.lastCall?.[1]).toMatchObject({ name: 'Sono', holders })
    await post({ intent: 'update-service', serviceItemId: String(OWN_ID), serviceName: 'Sono', ...boxes })
    expect(vi.mocked(updateServicePartAssignment).mock.lastCall?.[2]).toMatchObject({ name: 'Sono', holders })
  })

  it('is left as it is by a form that does not', async () => {
    await post({ intent: 'update-service', serviceItemId: String(OWN_ID), serviceName: 'Sono' })
    expect(vi.mocked(updateServicePartAssignment).mock.lastCall?.[2]).toMatchObject({ holders: undefined })
  })
})

describe('handleEditIntent — parts and services', () => {
  it.each(INTENTS)('%s refuses a part or service of another event', async (intent, fields) => {
    const result = await post({ intent, ...fields(FOREIGN_ID) })
    expect(result != null && 'reply' in result).toBe(true)
  })

  it.each(INTENTS)('%s goes through for a part or service of this event', async (intent, fields) => {
    const result = await post({ intent, ...fields(OWN_ID) })
    expect(result != null && 'message' in result).toBe(true)
  })

  it.each(LEGACY_INTENTS)(
    '%s from a previous form writes the item its old id names',
    async (intent, fields, writer) => {
      const result = await post({ intent, ...fields(OWN_LEGACY_ID) })
      expect(result != null && 'message' in result).toBe(true)
      expect(vi.mocked(writer() as (...args: unknown[]) => unknown).mock.calls[0][1]).toBe(OWN_ID)
    },
  )

  it.each(INTENTS)('%s refuses a form naming no item', async intent => {
    const result = await post({ intent, partName: 'Lecture de la Bible', serviceName: 'Sono' })
    expect(result != null && 'reply' in result).toBe(true)
  })
})

// « Où » on a meeting's part (design « TourA-Salles-Planning »): the save answers who the rooms it left freed, for the
// route to tell them on a published schedule; a room of another meeting is refused as an item of another event is.
describe('handleEditIntent — « Où » on a meeting part', () => {
  const where = { intent: 'update-part', partItemId: String(OWN_ID), partName: 'Lecture de la Bible' }
  const julie = { roomId: 52, previousAssigneeId: 301, previousAssistantId: null }

  it('answers who the rooms the part left freed', async () => {
    meetingRooms.outcome = { outcome: 'saved', freed: [julie] }
    const result = await post({ ...where, partRoomsManaged: 'on' })
    expect(result).toMatchObject({ freed: { itemId: OWN_ID, name: 'Lecture de la Bible', rooms: [julie] } })
  })

  it('refuses a room of another meeting', async () => {
    meetingRooms.outcome = { outcome: 'foreign-room' }
    const result = await post({ ...where, partRoomsManaged: 'on', partRooms: '999' })
    expect(result != null && 'reply' in result).toBe(true)
  })

  it('frees nobody when the form carries no « Où » (an older meeting’s copy)', async () => {
    meetingRooms.outcome = { outcome: 'saved', freed: [julie] }
    const result = await post(where)
    expect(result).toEqual({ message: expect.any(String), freed: undefined })
  })
})

// « Modifier la réunion » on the event itself: a moment's day and hours, or whole days' first and last day (D14, D59),
// as the event is stored.
describe('handleEditIntent — the event’s own fields', () => {
  it('saves a moment at its hours on its day, in the congregation’s zone', async () => {
    await post({ intent: 'update-event', name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45' })
    expect(vi.mocked(updateEvent).mock.calls[0][3]).toEqual({
      name: 'Réunion',
      startDate: new Date('2026-12-03T18:00:00Z'),
      endDate: new Date('2026-12-03T19:45:00Z'),
    })
  })

  it('saves whole days from the first day’s start to the last day’s end', async () => {
    await post({ intent: 'update-event', name: 'Congrès', date: '2026-12-04', lastDay: '2026-12-06' }, { allDay: true })
    expect(vi.mocked(updateEvent).mock.calls[0][3]).toEqual({
      name: 'Congrès',
      startDate: new Date('2026-12-03T23:00:00Z'),
      endDate: new Date('2026-12-06T22:59:00Z'),
    })
  })

  // A kind counted in attendance lasts one day (D23), and so do its events (user, 2026-11-30).
  it('refuses stretching an event of a counted kind past one day, saving nothing', async () => {
    const result = await post(
      { intent: 'update-event', name: 'Assemblée', date: '2026-12-04', lastDay: '2026-12-05' },
      { allDay: true, counted: true },
    )
    expect(updateEvent).not.toHaveBeenCalled()
    expect(JSON.stringify(result && 'reply' in result ? result.reply() : result)).toContain(
      JSON.stringify(m.programs_edit_last_day_counted()).slice(1, -1),
    )
    await post(
      { intent: 'update-event', name: 'Assemblée', date: '2026-12-04', lastDay: '2026-12-04' },
      { allDay: true, counted: true },
    )
    expect(updateEvent).toHaveBeenCalledTimes(1)
  })

  it('refuses a last day before the first, saving nothing', async () => {
    const result = await post(
      { intent: 'update-event', name: 'Congrès', date: '2026-12-04', lastDay: '2026-12-01' },
      { allDay: true },
    )
    expect(updateEvent).not.toHaveBeenCalled()
    expect(result).not.toHaveProperty('message')
  })

  it('refuses a moment without its hours', async () => {
    await post({ intent: 'update-event', name: 'Réunion', date: '2026-12-03' })
    expect(updateEvent).not.toHaveBeenCalled()
  })

  // What the event is decides, never what the form sends (D14): a stale or crafted form can't turn one into the other.
  it('keeps a moment a moment: a last day posted for it is refused without its hours, and ignored with them', async () => {
    await post({ intent: 'update-event', name: 'Réunion', date: '2026-12-03', lastDay: '2026-12-05' })
    expect(updateEvent).not.toHaveBeenCalled()
    await post({
      intent: 'update-event',
      name: 'Réunion',
      date: '2026-12-03',
      startTime: '19:00',
      endTime: '20:45',
      lastDay: '2026-12-05',
    })
    expect(vi.mocked(updateEvent).mock.calls[0][3]).toEqual({
      name: 'Réunion',
      startDate: new Date('2026-12-03T18:00:00Z'),
      endDate: new Date('2026-12-03T19:45:00Z'),
    })
  })

  it('keeps whole days whole days: hours posted without a last day are refused, naming the last day', async () => {
    const result = await post(
      { intent: 'update-event', name: 'Congrès', date: '2026-12-04', startTime: '19:00', endTime: '20:45' },
      { allDay: true },
    )
    expect(updateEvent).not.toHaveBeenCalled()
    expect(JSON.stringify(result && 'reply' in result ? result.reply() : result)).toContain('lastDay')
  })

  // A day that doesn't exist rolls over into the next month in JavaScript: refused, never saved, never a 500.
  it('refuses a first or last day that is not a calendar day', async () => {
    await post({ intent: 'update-event', name: 'Réunion', date: '2026-02-30', startTime: '19:00', endTime: '20:45' })
    await post({ intent: 'update-event', name: 'Congrès', date: '2026-12-04', lastDay: '2026-12-32' }, { allDay: true })
    expect(updateEvent).not.toHaveBeenCalled()
  })
})

// The schedules an intent fills, whose right the route checks on top of the event's (plan §10, D31).
describe('kindsFilledBy', () => {
  it('names the schedule a part or a duty intent fills', () => {
    expect(['add-part', 'update-part', 'delete-part'].map(kindsFilledBy)).toEqual([['part'], ['part'], ['part']])
    expect(['add-service', 'update-service', 'delete-service'].map(kindsFilledBy)).toEqual([
      ['service'],
      ['service'],
      ['service'],
    ])
  })

  it('names none for changing the event itself, an intent it no longer knows, or one it never did', () => {
    expect(kindsFilledBy('apply-template')).toEqual([])
    expect(kindsFilledBy('update-event')).toEqual([])
    expect(kindsFilledBy(null)).toEqual([])
    expect(kindsFilledBy('toString')).toEqual([])
  })
})

// « Modifier la réunion » saves its kind's questions with the event's own fields, all or none (D15, D60).
describe('update-event and its questions', () => {
  const fields = { intent: 'update-event', name: 'Réunion', date: '2027-03-04', startTime: '19:00', endTime: '20:45' }

  it('updates the event once its answers are saved', async () => {
    const result = await post(fields)
    expect(result).toMatchObject({ message: expect.any(String) })
    // The editor clears a blanked answer: not « Créer un nouvel évènement »'s keepGiven.
    expect(answers.options).toEqual([undefined])
    expect(vi.mocked(updateEvent)).toHaveBeenCalledTimes(1)
  })

  it('saves nothing of the form when an answer is refused, naming the question and why', async () => {
    answers.refused = { fieldId: 5, reason: 'link' }
    const result = (await post(fields)) as { reply: () => { error?: Record<string, string[]> } }
    expect(result.reply().error).toEqual({ 'field-5': ['link'] })
    expect(vi.mocked(updateEvent)).not.toHaveBeenCalled()
  })

  it('saves no answer when the event’s own fields are refused', async () => {
    const result = await post({ ...fields, name: '' })
    expect(result).toMatchObject({ status: 'error' })
    expect(answers.saves).toBe(0)
    expect(vi.mocked(updateEvent)).not.toHaveBeenCalled()
  })
})
