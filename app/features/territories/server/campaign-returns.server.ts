import { notify } from '~/features/notifications/index.server'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { CAMPAIGN_RETURNED_PAYLOAD, CAMPAIGN_RETURNED_TYPE } from './campaign-return-notifications.server'

const logger = createLogger('campaign-returns')

/** A territory a holder had out for the campaign, now taken back. */
export interface CampaignLoan {
  publisherId: number
  territoryId: number
  number: string
}

/**
 * Tells each holder whose territories a campaign returned on its own at its end: one notice each, listing them, so
 * they know there is nothing to hand back. A holder without an account that may receive notices is skipped. A notice
 * that cannot be written is logged, counted and skipped, so it never stops the campaign from ending; only a lost
 * transaction (`SavepointLostError`) is thrown again.
 */
export async function tellCampaignReturns(
  db: TransactionClient,
  ctx: { congregationId: number; campaign: { id: number; name: string }; loans: CampaignLoan[]; now: Date },
): Promise<{ sent: number; failed: number }> {
  const run = { sent: 0, failed: 0 }
  if (ctx.loans.length === 0) return run
  const { congregationId, campaign } = ctx
  const accounts = await accountsOf(
    db,
    congregationId,
    ctx.loans.map(loan => loan.publisherId),
  )

  const byAccount = new Map<number, { territoryId: number; number: string }[]>()
  for (const loan of ctx.loans) {
    const account = accounts.get(loan.publisherId)
    if (account == null) continue
    const territories = byAccount.get(account) ?? []
    territories.push({ territoryId: loan.territoryId, number: loan.number })
    byAccount.set(account, territories)
  }

  for (const [recipientId, territories] of byAccount) {
    const ok = await inSavepoint(db, async () => {
      const payload = CAMPAIGN_RETURNED_PAYLOAD.parse({ campaign: campaign.name, territories, link: '/me/territories' })
      await notify(db, {
        type: CAMPAIGN_RETURNED_TYPE,
        entityType: 'Campaign',
        entityId: campaign.id,
        congregationId,
        recipientId,
        leavesAt: ctx.now,
        payload,
      })
      return true
    }).catch(error => {
      if (error instanceof SavepointLostError) throw error
      logger.error('Campaign return notice not written', {
        congregationId,
        campaignId: campaign.id,
        recipientId,
        error,
        cause: error instanceof Error ? error.cause : undefined,
      })
      return false
    })
    if (ok) run.sent++
    else run.failed++
  }
  return run
}

/** The account a notice to each holder goes to, among those that may receive one: record → account. */
async function accountsOf(
  db: TransactionClient,
  congregationId: number,
  memberIds: number[],
): Promise<Map<number, number>> {
  const accounts = await db.userAccount.findMany({
    where: { memberId: { in: [...new Set(memberIds)] }, congregationId, ...notificationRecipientFilter },
    orderBy: { id: 'desc' },
    select: { id: true, memberId: true },
  })
  return new Map(accounts.flatMap(account => (account.memberId == null ? [] : [[account.memberId, account.id]])))
}
