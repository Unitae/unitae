import { render } from 'react-email'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import {
  programmeAssignmentReminder,
  programmeGroupDutyReminder,
  REMINDER_PAYLOAD,
  type ReminderAssignment,
} from './reminder-notifications.server'

const LECTURE: ReminderAssignment = {
  eventId: 1,
  eventName: 'Réunion de semaine',
  startsAt: '2026-12-17T18:00:00.000Z',
  allDay: false,
  assignmentName: 'Lecture',
  role: 'speaker',
}
const payload = (...assignments: ReminderAssignment[]) => ({ timeZone: 'Europe/Paris', assignments, link: '/board' })
const inbox = (locale: 'fr' | 'en', data: ReturnType<typeof payload>) =>
  runWithLocale(locale, () => programmeAssignmentReminder.inbox?.(data))

// Read the evening it is sent: 20:00 in Paris, the day before the meeting.
const EVENING = new Date('2026-12-16T19:00:00Z')

describe('the evening reminder’s words', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(EVENING)
  })
  afterEach(() => vi.useRealTimers())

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

  // To a group's overseer and assistant: the group's duty, its name in capitals as everywhere on screen.
  it('says a group’s duty with the group, to who leads it', () => {
    const duty = { ...LECTURE, assignmentName: 'Nettoyage', role: 'servant' as const, group: 'Nord' }
    const line = runWithLocale('fr', () => programmeGroupDutyReminder.inbox?.(payload(duty)))
    expect(line).toEqual({
      title: 'Demain, votre groupe : Nettoyage',
      text: 'Nettoyage (NORD), 19:00 · Réunion de semaine',
      link: '/board',
    })
    const two = runWithLocale('en', () => programmeGroupDutyReminder.inbox?.(payload(duty, duty)))
    expect(two?.title).toBe('Tomorrow, your group: 2 assignments')
  })

  it('writes the group’s e-mail with the group’s words and its name', async () => {
    const duty = { ...LECTURE, assignmentName: 'Nettoyage', role: 'servant' as const, group: 'Nord' }
    const congregation = { displayName: 'Test', baseUrl: 'https://test.org' } as CongregationInfo
    const text = await runWithLocale('fr', async () => {
      const email = programmeGroupDutyReminder.renderEmail({
        payload: payload(duty),
        recipient: { email: 'r@test.org', firstname: 'Jean' },
        congregation,
      })
      return (await render(email, { plainText: true })).replace(/\s+/g, ' ')
    })
    expect(text).toContain('Pour rappel, voici les attributions de votre groupe demain :')
    expect(text).toContain('Nettoyage (NORD)')
  })

  // Kept in the bell, a reminder read later says the day from the day it is read, never a stale "Tomorrow".
  it('says the day from the day it is read', () => {
    const at = (iso: string, locale: 'fr' | 'en' = 'fr') => {
      vi.setSystemTime(new Date(iso))
      return inbox(locale, payload(LECTURE))?.title
    }
    expect(at('2026-12-16T22:59:00Z')).toBe('Demain : Lecture')
    expect(at('2026-12-16T23:00:00Z')).toBe('Aujourd’hui : Lecture')
    expect(at('2026-12-17T08:00:00Z', 'en')).toBe('Today: Lecture')
    expect(at('2026-12-18T08:00:00Z')).toBe('Hier : Lecture')
    expect(at('2026-12-20T08:00:00Z')).toBe('Il y a 3 jours : Lecture')
    expect(at('2027-01-05T08:00:00Z')).toBe('Jeudi 17 déc. : Lecture')
  })
})

describe('when a reminder stops being true', () => {
  it('expires as the day it reminds of begins, in the congregation’s zone', () => {
    // 17 December 19:00 in Paris: the day begins at 23:00 UTC on the 16th.
    const expected = new Date('2026-12-16T23:00:00.000Z')
    expect(programmeAssignmentReminder.expiresAt?.(payload(LECTURE))).toEqual(expected)
    expect(programmeGroupDutyReminder.expiresAt?.(payload(LECTURE))).toEqual(expected)
  })
})
