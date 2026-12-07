import { createElement } from 'react'
import TwoFactorChanged, { type TwoFactorChange } from '~/features/authentication/emails/two-factor-changed'
import * as m from '~/i18n/paraglide/messages'
import { resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { sendEmail } from '~/shared/infra/mailer.server'
import { displayFirstname } from '~/shared/utils/display-name'
import { accountLocale, runWithLocale } from '~/shared/utils/locale-scope.server'

/**
 * Tells the account's owner that its two-step verification changed, so a change they did not make is seen. Sent in
 * the account's own language, to its own address alone. Returns false when it could not be sent; never throws.
 */
export async function sendTwoFactorChangedEmail(userId: number, change: TwoFactorChange): Promise<boolean> {
  const user = await db.userAccount.findFirst({
    where: { id: userId },
    include: { member: { select: { firstname: true } } },
  })
  if (user == null) return false

  const congregation = await resolveCongregation(user.congregationId)
  return runWithLocale(accountLocale(user, congregation.locale), async () => {
    try {
      await sendEmail({
        to: user.email,
        from: congregation.emailFrom,
        subject: m.email_two_factor_changed_subject(),
        react: createElement(TwoFactorChanged, {
          email: user.email,
          firstname: displayFirstname(user) ?? undefined,
          change,
          platformName: congregation.displayName,
        }),
      })
      return true
    } catch (error) {
      logger.error('Failed to send two-factor change email', { userId, change, error })
      return false
    }
  })
}
