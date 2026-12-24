import type { Campaign } from '~/database/generated/client'
import { CampaignRegularEndAction } from '~/features/territories/model/campaign-lifecycle.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import * as pauseAggregate from './attribution-pause.aggregate'

// Apart from campaign-lifecycle.workflow, whose notices import the notifications, which import this feature's index:
// exported from there, it would close that circle.

/**
 * What a campaign's end does to the loans, from its end options; tells nobody. Also run by the restore of an archive,
 * for a campaign that ends by being restored or that had ended here already: running it again changes nothing.
 */
export async function settleEndedCampaignLoans(
  db: TransactionClient,
  campaign: Pick<Campaign, 'id' | 'endCloseCampaign' | 'endRegularAction'>,
  congregationId: number,
  actorId: number,
  now: Date = new Date(),
) {
  const transition = { congregationId, campaignId: campaign.id, territoryIds: null, actorId, now }

  const closedCampaign = campaign.endCloseCampaign
    ? await pauseAggregate.closeOpenCampaignAttributions(db, transition)
    : 0
  let resumed = 0
  let closedRegulars = 0
  if (campaign.endRegularAction === CampaignRegularEndAction.Resume) {
    resumed = await pauseAggregate.resumePausedBy(db, transition)
  } else if (campaign.endRegularAction === CampaignRegularEndAction.Close) {
    closedRegulars = await pauseAggregate.closePausedBy(db, transition)
  }
  // KeepPaused: released later by the manual resume action.

  return { closedCampaign, resumed, closedRegulars }
}
