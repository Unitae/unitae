import { render } from 'react-email'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import { TERRITORY_REMINDER_PAYLOAD, territoryAttributionReminder } from './territory-reminder-notifications.server'

const payload = (...numbers: string[]) => ({
  timeZone: 'Europe/Paris',
  dueDay: '2026-12-23',
  territories: numbers.map((number, index) => ({ territoryId: index + 1, number })),
  link: '/me/territories/1',
})
const inbox = (locale: 'fr' | 'en' | 'pt-PT', data: ReturnType<typeof payload>) =>
  runWithLocale(locale, () => territoryAttributionReminder.inbox?.(data))

// Read the morning it is sent: 10:00 in Paris, a week before the due day.
const MORNING = new Date('2026-12-16T09:00:00Z')

describe('the territory reminder’s words', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(MORNING)
  })
  afterEach(() => vi.useRealTimers())

  it('names the territory and when it is due back, in the reader’s language', () => {
    expect(inbox('fr', payload('12'))).toEqual({
      title: 'Territoire 12 : à rendre dans 7 jours',
      text: 'Territoire 12 · À rendre le mercredi 23 décembre',
      link: '/me/territories/1',
    })
    expect(inbox('en', payload('12'))?.title).toBe('Territory 12: due back in 7 days')
    expect(inbox('pt-PT', payload('12'))?.title).toBe('Território 12: a devolver dentro de 7 dias')
  })

  it('counts several', () => {
    const line = inbox('fr', payload('12', '14'))
    expect(line?.title).toBe('2 territoires : à rendre dans 7 jours')
    expect(line?.text).toBe('Territoire 12, Territoire 14 · À rendre le mercredi 23 décembre')
  })

  // Kept in the bell, it says the due day from the day it is read.
  it('says the due day from the day it is read', () => {
    vi.setSystemTime(new Date('2026-12-22T09:00:00Z'))
    expect(inbox('fr', payload('12'))?.title).toBe('Territoire 12 : à rendre demain')
    vi.setSystemTime(new Date('2026-12-23T09:00:00Z'))
    expect(inbox('en', payload('12'))?.title).toBe('Territory 12: due back today')
  })

  it('refuses a day or a zone it could not write out', () => {
    expect(TERRITORY_REMINDER_PAYLOAD.safeParse({ ...payload('12'), dueDay: 'nope' }).success).toBe(false)
    expect(TERRITORY_REMINDER_PAYLOAD.safeParse({ ...payload('12'), timeZone: 'Mars/Olympus' }).success).toBe(false)
    expect(TERRITORY_REMINDER_PAYLOAD.safeParse(payload()).success).toBe(false)
    expect(TERRITORY_REMINDER_PAYLOAD.safeParse(payload('12')).success).toBe(true)
  })

  it('writes the e-mail with the day and the territories', async () => {
    const congregation = { displayName: 'Test', baseUrl: 'https://test.org' } as CongregationInfo
    const text = await runWithLocale('fr', async () => {
      const email = territoryAttributionReminder.renderEmail({
        payload: payload('12'),
        recipient: { email: 'r@test.org', firstname: 'Jean' },
        congregation,
      })
      return (await render(email, { plainText: true })).replace(/\s+/g, ' ')
    })
    expect(text).toContain('Pour rappel, à rendre le mercredi 23 décembre : Territoire 12')
    expect(text).toContain('https://test.org/me/territories/1')
    expect(text).toContain('À RENDRE DANS 7 JOURS.')
    expect(text).toContain('Ouvrir le territoire')
  })
})

describe('when a territory reminder stops being true', () => {
  it('expires as its due day begins, in the congregation’s zone', () => {
    expect(territoryAttributionReminder.expiresAt?.(payload('12'))).toEqual(new Date('2026-12-22T23:00:00.000Z'))
  })
})
