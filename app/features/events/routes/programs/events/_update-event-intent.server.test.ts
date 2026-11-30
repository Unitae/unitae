import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modifier la réunion » on the event itself, called directly: the event as stored decides between a moment and whole
// days (D14, D59), and an event of a counted kind lasts one day (D23). The intents' dispatch is covered through
// handleEditIntent (_edit-event-intents.server.test.ts).

vi.mock('~/features/events/server/event-parts.server', () => ({ updateEvent: vi.fn() }))
const saveEventFieldAnswers = vi.hoisted(() => vi.fn())
vi.mock('./_event-field-answers.server', () => ({
  saveEventFieldAnswers,
  fieldRefusalErrors: () => ({}),
}))

const { handleUpdateEvent } = await import('./_update-event-intent.server')
const { updateEvent } = await import('~/features/events/server/event-parts.server')

function update(fields: Record<string, string>, stored: { allDay: boolean; counted: boolean }) {
  const formData = new FormData()
  formData.set('intent', 'update-event')
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return handleUpdateEvent(formData, {} as never, 40, 7, 3, 'Europe/Paris', stored)
}

beforeEach(() => {
  vi.resetAllMocks()
  saveEventFieldAnswers.mockResolvedValue(null)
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
})
