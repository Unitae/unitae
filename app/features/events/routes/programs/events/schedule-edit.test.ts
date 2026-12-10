import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modifier le planning »: the editor's loader narrowed to one schedule. The editor checks the right to change
// that schedule (loadEditor, faked here: it refuses by redirecting); the page names the schedule and its section.

const state = vi.hoisted(() => ({ asked: [] as (number | null)[], refuse: false }))

vi.mock('./_edit-event-editor.server', () => ({
  // The editor sends the focused schedule alone (and refuses by redirecting).
  loadEditor: (_args: unknown, focusId: number | null) => {
    state.asked.push(focusId)
    if (state.refuse)
      return Promise.reject(new Response(null, { status: 302, headers: { Location: '/programs/events/40' } }))
    const schedules = [
      { id: 1, kind: 'programme', name: null },
      { id: 2, kind: 'duty', name: 'Services' },
      { id: 3, kind: 'duty', name: 'Visioconférence' },
    ].filter(schedule => schedule.id === focusId)
    return Promise.resolve({ event: { id: 40, schedules } })
  },
}))
vi.mock('./edit', () => ({ action: vi.fn() }))

const { loader } = await import('./schedule-edit')
const { respond } = await import('~/tests/helpers/route-action')

const load = (scheduleId: string) =>
  loader({
    params: { eventId: '40', scheduleId },
    request: new Request(`https://unitae.test/programs/events/40/schedules/${scheduleId}/edit`),
    context: {},
  } as never)

beforeEach(() => {
  state.asked = []
  state.refuse = false
})

describe('« Modifier le planning »', () => {
  it('asks the editor for that schedule, and names it on the page', async () => {
    expect(await load('1')).toMatchObject({ focus: { id: 1, kind: 'programme', name: null } })
    expect(await load('3')).toMatchObject({ focus: { id: 3, kind: 'duty', name: 'Visioconférence' } })
    expect(state.asked).toEqual([1, 3])
  })

  it('goes where the editor sends a caller who may not change that schedule', async () => {
    state.refuse = true
    const response = await respond(() => load('2'))
    expect(response.headers.get('Location')).toBe('/programs/events/40')
  })

  it('sends back to the event a schedule that is not the event’s', async () => {
    const response = await respond(() => load('99'))
    expect(response.headers.get('Location')).toBe('/programs/events/40')
  })
})
