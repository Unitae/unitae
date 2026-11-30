import { describe, expect, it, vi } from 'vitest'
import { buildAssignmentShareText, buildRoomShareTexts, buildShareTextsForEvent } from './build-share-message.server'

const EVENT = {
  name: 'Réunion de semaine',
  startDate: new Date('2026-09-03T17:30:00.000Z'), // 19:30 Europe/Paris
}

const PRESET = {
  key: 'custom-kind',
  shareMessage:
    'Bonjour {{assigneeFirstname}},\n\nTu as {{partName}} le {{date}} à {{time}}.\nSujet : {{topic}}\nDurée : {{duration}}\nAvec : {{assistant}}\n\n{{link}}',
}

function args(overrides: Record<string, unknown> = {}) {
  return {
    part: {
      name: 'Lecture de la Bible',
      section: 'Joyaux spirituels',
      topic: 'Proverbes 3',
      note: '',
      durationMin: 4,
      assignee: { firstname: 'Jean', lastname: 'Dupont' },
      assistant: null,
      externalSpeaker: null,
      preset: PRESET,
    },
    event: EVENT,
    link: '/board/dynamic/7/viewer?eventId=12',
    baseUrl: 'https://lyon.unitae.app',
    congregationName: 'Assemblée de Lyon',
    locale: 'fr',
    timezone: 'Europe/Paris',
    ...overrides,
  }
}

function withPart(patch: Record<string, unknown>) {
  return args({ part: { ...args().part, ...patch } })
}

describe('buildAssignmentShareText', () => {
  it('builds the message for an assigned part', () => {
    const text = buildAssignmentShareText(args())

    expect(text).toContain('Bonjour Jean,')
    expect(text).toContain('Tu as Lecture de la Bible')
  })

  it('makes the link absolute — a relative path is useless in an SMS', () => {
    const text = buildAssignmentShareText(args())

    expect(text).toContain('https://lyon.unitae.app/board/dynamic/7/viewer?eventId=12')
  })

  it('formats the date and time in the congregation timezone', () => {
    const text = buildAssignmentShareText(args())

    expect(text).toContain('19:30')
    expect(text).toContain('jeudi 3 septembre')
  })

  // Whole days have no time (D14): their day, or their first and last, and never « 00:00 ».
  it('gives an event of whole days its days, never a time', () => {
    const allDay = { name: 'Assemblée', allDay: true, startDate: new Date('2026-12-06T23:00:00Z') }
    const oneDay = buildAssignmentShareText(args({ event: { ...allDay, endDate: new Date('2026-12-07T22:59:00Z') } }))
    expect(oneDay).toContain('le lundi 7 décembre.')
    expect(oneDay).not.toContain('00:00')
    const days = buildAssignmentShareText(args({ event: { ...allDay, endDate: new Date('2026-12-08T22:59:00Z') } }))
    expect(days).toContain('le lundi 7 décembre – mardi 8 décembre.')
  })

  it('returns null when nobody is assigned — there is no one to message', () => {
    expect(buildAssignmentShareText(withPart({ assignee: null }))).toBeNull()
  })

  it('returns null when the part has no kind', () => {
    expect(buildAssignmentShareText(withPart({ preset: null }))).toBeNull()
  })

  it('returns null when the kind carries no message', () => {
    expect(buildAssignmentShareText(withPart({ preset: { key: 'custom-kind', shareMessage: '   ' } }))).toBeNull()
  })

  it('shares to an external speaker too — they are assigned like anyone else', () => {
    const text = buildAssignmentShareText(withPart({ assignee: null, externalSpeaker: { name: 'Pierre Martin' } }))

    expect(text).toContain('Pierre Martin')
  })

  it('drops the optional lines when the details are empty', () => {
    const text = buildAssignmentShareText(withPart({ topic: '', durationMin: null, assistant: null }))

    expect(text).not.toContain('Sujet :')
    expect(text).not.toContain('Durée :')
    expect(text).not.toContain('Avec :')
    // The core sentence survives.
    expect(text).toContain('Tu as Lecture de la Bible')
  })

  it('returns null when every line renders away, not an empty string', () => {
    // A body whose only variable is empty renders to nothing. The caller tests
    // for null, so returning '' would work by accident rather than by contract.
    const text = buildAssignmentShareText(
      withPart({ assistant: null, preset: { key: 'custom-kind', shareMessage: 'Avec {{assistant}}' } }),
    )

    expect(text).toBeNull()
  })

  it('falls back to the full name when a member has no first name', () => {
    const text = buildAssignmentShareText(withPart({ assignee: { firstname: null, lastname: 'Dupont' } }))

    expect(text).toContain('Bonjour Dupont,')
  })

  it('treats a whitespace-only name as nobody', () => {
    expect(buildAssignmentShareText(withPart({ assignee: { firstname: '  ', lastname: '  ' } }))).toBeNull()
  })

  it('includes the assistant when there is one', () => {
    const text = buildAssignmentShareText(withPart({ assistant: { firstname: 'Marc', lastname: 'Petit' } }))

    expect(text).toContain('Marc Petit')
  })

  it('renders the duration with a unit rather than a bare number', () => {
    expect(buildAssignmentShareText(args())).toContain('4 min')
  })

  it('formats in English for an English congregation', () => {
    const text = buildAssignmentShareText(args({ locale: 'en' }))

    expect(text).toContain('September')
  })
})

describe('buildShareTextsForEvent', () => {
  const congregation = {
    baseUrl: 'https://lyon.unitae.app',
    displayName: 'Assemblée de Lyon',
    locale: 'fr',
    timezone: 'Europe/Paris',
  }

  // The programme's own schedule decides (plan §10, 5b); the event reads released, as a half-published one does.
  function eventWith(parts: unknown[], programme = 'published') {
    return {
      id: 12,
      templateId: 3,
      name: 'Réunion de semaine',
      startDate: EVENT.startDate,
      status: 'released',
      schedules: [
        { kind: 'programme', status: programme },
        { kind: 'duty', status: 'published' },
      ],
      eventParts: parts,
    }
  }

  function part(id: number, patch: Record<string, unknown> = {}) {
    return { ...args().part, id, ...patch }
  }

  it('keys the messages by part id', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')

    const texts = await buildShareTextsForEvent(eventWith([part(7)]) as never, congregation, resolveLink)

    expect(Object.keys(texts)).toEqual(['7'])
  })

  it('resolves the programme link once for the whole event, not once per part', async () => {
    // One database round trip regardless of how many parts the event has.
    const resolveLink = vi.fn().mockResolvedValue('/board')

    await buildShareTextsForEvent(eventWith([part(1), part(2), part(3)]) as never, congregation, resolveLink)

    expect(resolveLink).toHaveBeenCalledTimes(1)
  })

  it('handles an event with no parts', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')

    expect(await buildShareTextsForEvent(eventWith([]) as never, congregation, resolveLink)).toEqual({})
  })

  it('omits parts with nothing to send instead of storing an empty string', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')

    const texts = await buildShareTextsForEvent(
      eventWith([part(1), part(2, { assignee: null }), part(3, { preset: null })]) as never,
      congregation,
      resolveLink,
    )

    expect(Object.keys(texts)).toEqual(['1'])
  })
  it('shares nothing from a programme that has not been released yet', async () => {
    // The board only renders released events, so the link would land the reader
    // on a programme without their assignment. It also matches the notification
    // path, which deliberately stays quiet on drafts.
    const resolveLink = vi.fn().mockResolvedValue('/board')

    const texts = await buildShareTextsForEvent(eventWith([part(7)], 'draft') as never, congregation, resolveLink)

    expect(texts).toEqual({})
  })

  it('shares nothing from an event whose programme alone is a draft, its duties published', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')
    const event = { ...eventWith([part(7)], 'draft'), status: 'released' }
    expect(await buildShareTextsForEvent(event as never, congregation, resolveLink)).toEqual({})
  })

  it('does not even resolve a link for a draft', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')

    await buildShareTextsForEvent(eventWith([part(7)], 'draft') as never, congregation, resolveLink)

    expect(resolveLink).not.toHaveBeenCalled()
  })
})

// Each room of a part held in several rooms (parallel rooms R4): the part's message with the room's people, keyed by
// room; a draft shares nothing, and the link is looked up once.
describe('buildRoomShareTexts', () => {
  const congregation = {
    baseUrl: 'https://lyon.unitae.app',
    displayName: 'Assemblée de Lyon',
    locale: 'fr',
    timezone: 'Europe/Paris',
  }
  const event = (programme = 'published') => ({
    id: 12,
    templateId: 3,
    name: 'Réunion de semaine',
    startDate: EVENT.startDate,
    schedules: [{ kind: 'programme', status: programme }],
    eventParts: [{ ...args().part, id: 7 }],
  })
  const room = (roomId: number, firstname: string) => ({
    room: `Salle ${roomId}`,
    roomId,
    isMain: roomId === 1,
    order: roomId - 1,
    itemId: 7,
    assignee: { id: roomId, firstname, lastname: 'L' },
    assistant: null,
    externalSpeaker: null,
    hasConflict: false,
  })

  it('gives each room its own message, its person in it, keyed by room', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')
    const texts = await buildRoomShareTexts(
      event() as never,
      { 7: [room(1, 'Paul'), room(2, 'Jean')] },
      congregation,
      resolveLink,
    )
    expect(Object.keys(texts)).toEqual(['7:1', '7:2'])
    expect(texts['7:2']).toContain('Jean')
    expect(texts['7:2']).not.toContain('Paul')
    expect(resolveLink).toHaveBeenCalledTimes(1)
  })

  it('shares nothing from a draft programme, nor with no part in several rooms', async () => {
    const resolveLink = vi.fn().mockResolvedValue('/board')
    expect(
      await buildRoomShareTexts(event('draft') as never, { 7: [room(1, 'Paul')] }, congregation, resolveLink),
    ).toEqual({})
    expect(await buildRoomShareTexts(event() as never, {}, congregation, resolveLink)).toEqual({})
    expect(resolveLink).not.toHaveBeenCalled()
  })
})
