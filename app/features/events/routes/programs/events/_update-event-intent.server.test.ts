import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modifier la réunion » on the event itself, called directly: the event as stored decides between a moment and whole
// days, and an event of a counted kind lasts one day. The intents' dispatch is covered through
// handleEditIntent (_edit-event-intents.server.test.ts).

vi.mock('~/features/events/server/event-record.server', () => ({ updateEvent: vi.fn() }))
// Group 66 is not the congregation's: refused.
const setEventAudience = vi.hoisted(() => vi.fn())
vi.mock('~/features/events/server/event-audience.server', () => ({
  setEventAudience,
  audienceRefusalMessage: (refused: string) => `refused ${refused}`,
}))
const saveEventFieldAnswers = vi.hoisted(() => vi.fn())
vi.mock('./_event-field-answers.server', () => ({
  saveEventFieldAnswers,
  fieldRefusalErrors: () => ({}),
}))

const { handleUpdateEvent } = await import('./_update-event-intent.server')
const { updateEvent } = await import('~/features/events/server/event-record.server')

function update(fields: Record<string, string>, stored: { allDay: boolean; counted: boolean }) {
  const formData = new FormData()
  formData.set('intent', 'update-event')
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  // The savepoint the form's writes share: a refusal undoes what came before it.
  return handleUpdateEvent(formData, { $executeRawUnsafe: vi.fn() } as never, 40, 7, 3, 'Europe/Paris', stored)
}

beforeEach(() => {
  vi.resetAllMocks()
  saveEventFieldAnswers.mockResolvedValue(null)
  setEventAudience.mockImplementation(async (_db: unknown, _id: number, audience: { groups: number[] }) =>
    audience.groups.includes(66) ? { refused: 'unknown' } : { changed: true },
  )
})

describe('handleUpdateEvent', () => {
  it('saves whole days over their days, and a moment at its hours', async () => {
    await update({ name: 'Congrès', date: '2026-12-04', lastDay: '2026-12-06' }, { allDay: true, counted: false })
    expect(vi.mocked(updateEvent).mock.calls[0][3]).toEqual({
      name: 'Congrès',
      startDate: new Date('2026-12-03T23:00:00Z'),
      endDate: new Date('2026-12-06T22:59:00Z'),
    })
    await update(
      { name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45' },
      { allDay: false, counted: true },
    )
    expect(vi.mocked(updateEvent).mock.calls[1][3]).toEqual({
      name: 'Réunion',
      startDate: new Date('2026-12-03T18:00:00Z'),
      endDate: new Date('2026-12-03T19:45:00Z'),
    })
  })

  it('saves the format the form sends, clears it on « Non précisé », and leaves it alone when the form has no field', async () => {
    await update(
      { name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45', format: 'Hybrid' },
      {
        allDay: false,
        counted: true,
      },
    )
    await update(
      { name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45', format: '__none__' },
      {
        allDay: false,
        counted: true,
      },
    )
    await update(
      { name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45' },
      {
        allDay: false,
        counted: true,
      },
    )
    const payloads = vi.mocked(updateEvent).mock.calls.map(call => call[3])
    expect(payloads[0]).toMatchObject({ format: 'Hybrid' })
    expect(payloads[1]).toMatchObject({ format: null })
    expect(payloads[2]).not.toHaveProperty('format')
  })

  it('refuses whole days past one on a counted kind, saving nothing', async () => {
    const result = await update(
      { name: 'Assemblée', date: '2026-12-04', lastDay: '2026-12-05' },
      { allDay: true, counted: true },
    )
    expect(result).not.toHaveProperty('message')
    // Refused before its kind's questions are answered: nothing of the form is saved.
    expect(saveEventFieldAnswers).not.toHaveBeenCalled()
    expect(updateEvent).not.toHaveBeenCalled()
  })

  // « Pour qui »: saved with the rest of the form, or nothing of it is; left alone when the form does not ask.
  describe('who it is for', () => {
    const moment = { name: 'Réunion', date: '2026-12-03', startTime: '19:00', endTime: '20:45' }
    const stored = { allDay: false, counted: false }

    it('saves it with the rest', async () => {
      const result = await update(
        { ...moment, audience: JSON.stringify({ groups: [5], roles: [], members: [] }) },
        stored,
      )
      expect(result).toHaveProperty('message')
      expect(setEventAudience.mock.calls[0]?.[2]).toEqual({ restricted: true, groups: [5], roles: [], members: [] })
      expect(updateEvent).toHaveBeenCalled()
    })

    it('says why it is refused, under it, saving nothing else', async () => {
      const result = await update(
        { ...moment, audience: JSON.stringify({ groups: [66], roles: [], members: [] }) },
        stored,
      )
      const reply = (result as { reply: () => { error?: Record<string, string[]> } }).reply()
      expect(reply.error?.audience).toEqual(['refused unknown'])
      expect(updateEvent).not.toHaveBeenCalled()
    })

    it('leaves it alone when the form does not carry it', async () => {
      await update(moment, stored)
      expect(setEventAudience).not.toHaveBeenCalled()
    })
  })
})
