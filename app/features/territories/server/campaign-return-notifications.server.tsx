import { z } from 'zod'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import CampaignTerritoriesReturned from '../emails/campaign-territories-returned'

/** To a holder whose territories a campaign took back on its own at its end. */
export const CAMPAIGN_RETURNED_TYPE = 'territory.campaign.returned'

/** What the notice carries; checked when it is written (tellCampaignReturns) and when it is read. */
export const CAMPAIGN_RETURNED_PAYLOAD = z.object({
  campaign: z.string(),
  territories: z.array(z.object({ territoryId: z.number().int().positive(), number: z.string() })).min(1),
  link: z.string(),
})

type CampaignReturnedPayload = z.infer<typeof CAMPAIGN_RETURNED_PAYLOAD>

const names = (payload: CampaignReturnedPayload) =>
  payload.territories.map(territory => m.territories_view_title({ number: territory.number }))

/** "Territory 12: the “Memorial” campaign is over", or how many when there are several. */
function titleOf(payload: CampaignReturnedPayload): string {
  const [only, ...others] = payload.territories
  return others.length === 0 && only != null
    ? m.territory_campaign_returned_title({ number: only.number, campaign: payload.campaign })
    : m.territory_campaign_returned_titles({ count: payload.territories.length, campaign: payload.campaign })
}

/** That it was returned and nothing is left to do; the territories named when there are several. */
const textOf = (payload: CampaignReturnedPayload) =>
  payload.territories.length === 1
    ? m.territory_campaign_returned_text()
    : m.territory_campaign_returned_texts({ territories: names(payload).join(', ') })

// Written when the campaign ends, by its date or by hand (`endCampaign`), as a waiting notice leaving at once: it
// rides the ending's transaction, so a campaign that fails to end tells nobody. `debounceMinutes` must stay above 0:
// only a delayed type is written as a waiting `NotificationEvent`; `leavesAt` then makes it leave at the next pass.
export const territoryCampaignReturned = defineNotificationType({
  type: CAMPAIGN_RETURNED_TYPE,
  category: { key: 'my-territories', label: () => m.my_territories_title() },
  label: () => m.notification_territory_campaign_returned(),
  description: () => m.notification_territory_campaign_returned_description(),
  audience: { member: true },
  routing: { debounceMinutes: 1, recipientStrategy: 'entity-user' },
  payload: CAMPAIGN_RETURNED_PAYLOAD,
  subject: payload => titleOf(payload),
  renderEmail: ({ payload, recipient, congregation }) => (
    <CampaignTerritoriesReturned
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      campaign={payload.campaign}
      territories={names(payload)}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  // Names only the reader's own territories and the campaign: nothing about another person.
  inbox: payload => ({ title: titleOf(payload), text: textOf(payload), link: payload.link }),
  example: { campaign: 'Memorial', territories: [{ territoryId: 1, number: '12' }], link: '/me/territories' },
})
