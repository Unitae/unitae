import { describe, expect, it } from 'vitest'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import { programmeAssignmentReminder, REMINDER_PAYLOAD } from './reminder-notifications.server'

const LECTURE = {
  eventId: 1,
  eventName: 'Réunion de semaine',
  startsAt: '2026-12-17T18:00:00.000Z',
  allDay: false,
  assignmentName: 'Lecture',
  role: 'speaker' as const,
}
const payload = (...assignments: (typeof LECTURE)[]) => ({ timeZone: 'Europe/Paris', assignments, link: '/board' })
const inbox = (locale: 'fr' | 'en', data: ReturnType<typeof payload>) =>
  runWithLocale(locale, () => programmeAssignmentReminder.inbox?.(data))

describe('the evening reminder’s words', () => {
  it('names the one assignment, with its time in the congregation’s zone, in the reader’s language', () => {
    expect(inbox('fr', payload(LECTURE))).toEqual({
      title: 'Demain : Lecture',
      text: 'Lecture, 19:00 · Réunion de semaine',
      link: '/board',
    })
    expect(inbox('en', payload(LECTURE))?.title).toBe('Tomorrow: Lecture')
  })

  it('counts several, each line in the order given', () => {
    const later = { ...LECTURE, assignmentName: 'Prière', startsAt: '2026-12-17T19:30:00.000Z' }
    const line = inbox('fr', payload(LECTURE, later))
    expect(line?.title).toBe('Demain : 2 attributions')
    expect(line?.text).toBe('Lecture, 19:00 · Réunion de semaine · Prière, 20:30 · Réunion de semaine')
  })

  it('says all day, not a time, for an event of the whole day; and the room of a part held in several', () => {
    const allDay = { ...LECTURE, allDay: true, room: { name: 'Salle B', isMain: false } }
    expect(inbox('fr', payload(allDay))?.text).toBe('Lecture — Salle B, toute la journée · Réunion de semaine')
  })

  // Checked when written: what the bell could not read later fails at once.
  it('refuses a date or a zone it could not write out', () => {
    expect(REMINDER_PAYLOAD.safeParse(payload({ ...LECTURE, startsAt: 'nope' })).success).toBe(false)
    expect(REMINDER_PAYLOAD.safeParse({ ...payload(LECTURE), timeZone: 'Mars/Olympus' }).success).toBe(false)
    expect(REMINDER_PAYLOAD.safeParse(payload(LECTURE)).success).toBe(true)
  })
})
