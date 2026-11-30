import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modifier le planning » (D38): the editor's loader narrowed to one schedule. The editor checks the right to change
// that schedule (loadEditor, faked here: it refuses by redirecting); the page names the schedule and its section.

const state = vi.hoisted(() => ({ asked: [] as (number | null)[], refuse: false }))

vi.mock('./edit', () => ({
  loadEditor: (_args: unknown, focusId: number | null) => {
    state.asked.push(focusId)
    if (state.refuse)
      return Promise.reject(new Response(null, { status: 302, headers: { Location: '/programs/events/40' } }))
    return Promise.resolve({
      event: {
        id: 40,
        schedules: [
          { id: 1, kind: 'programme', name: null },
          { id: 2, kind: 'duty', name: 'Services' },
          { id: 3, kind: 'duty', name: 'Visioconférence' },
        ],
      },
      canFillParts: true,
      canFillServices: true,
      fillableSchedules: [2, 3],
    })
  },
  action: vi.fn(),
}))

const { loader } = await import('./schedule-edit')
const { respond } = await import('~/tests/helpers/route-action')

const load = (scheduleId: string) => loader({ params: { eventId: '40', scheduleId }, context: {} } as never)

beforeEach(() => {
  state.asked = []
  state.refuse = false
})

describe('« Modifier le planning »', () => {
  it('asks the editor for that schedule, and narrows the page to it', async () => {
    expect(await load('1')).toMatchObject({
      focus: { id: 1, kind: 'programme', name: null },
      canFillParts: true,
      canFillServices: false,
    })
    expect(await load('3')).toMatchObject({
      focus: { id: 3, kind: 'duty', name: 'Visioconférence' },
      canFillParts: false,
      canFillServices: true,
    })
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
