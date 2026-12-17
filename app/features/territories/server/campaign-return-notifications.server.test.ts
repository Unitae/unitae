import { render } from 'react-email'
import { describe, expect, it } from 'vitest'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import { CAMPAIGN_RETURNED_PAYLOAD, territoryCampaignReturned } from './campaign-return-notifications.server'

const payload = (...numbers: string[]) => ({
  campaign: 'Mémorial',
  territories: numbers.map((number, index) => ({ territoryId: index + 1, number })),
  link: '/me/territories',
})
const inbox = (locale: 'fr' | 'en' | 'pt-PT', data: ReturnType<typeof payload>) =>
  runWithLocale(locale, () => territoryCampaignReturned.inbox?.(data))

describe('the words of a campaign that took territories back', () => {
  it('names the territory and the campaign, and says there is nothing to hand back', () => {
    expect(inbox('fr', payload('12'))).toEqual({
      title: 'Territoire 12 : la campagne « Mémorial » est terminée',
      text: 'Rentré automatiquement : vous n’avez rien à rendre.',
      link: '/me/territories',
    })
    expect(inbox('en', payload('12'))?.title).toBe('Territory 12: the “Mémorial” campaign is over')
    expect(inbox('pt-PT', payload('12'))?.text).toBe('Devolvido automaticamente: não tem nada a devolver.')
  })

  it('counts several and names them', () => {
    expect(inbox('fr', payload('12', '14'))).toMatchObject({
      title: '2 territoires : la campagne « Mémorial » est terminée',
      text: 'Territoire 12, Territoire 14 · Rentrés automatiquement : vous n’avez rien à rendre.',
    })
  })

  it('refuses a notice without a territory', () => {
    expect(CAMPAIGN_RETURNED_PAYLOAD.safeParse(payload()).success).toBe(false)
  })

  it('writes the e-mail with the campaign and the territories', async () => {
    const congregation = { displayName: 'Test', baseUrl: 'https://test.org' } as CongregationInfo
    const text = await runWithLocale('fr', async () => {
      const email = territoryCampaignReturned.renderEmail({
        payload: payload('12'),
        recipient: { email: 'r@test.org', firstname: 'Jean' },
        congregation,
      })
      return (await render(email, { plainText: true })).replace(/\s+/g, ' ')
    })
    expect(text).toContain('La campagne « Mémorial » est terminée. Ces territoires, sortis pour elle, ont été rentrés')
    expect(text).toContain('Territoire 12')
    expect(text).toContain('https://test.org/me/territories')
  })
})
