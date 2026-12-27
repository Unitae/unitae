import { createElement } from 'react'
import VerifyEmailTemplate from '~/features/authentication/emails/verify-email'
import { resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { displayFirstname } from '~/shared/utils/display-name'
import { createEmailVerificationToken, discardEmailVerificationToken } from './email-verification.server'
import { sendVerificationEmail } from './send-verification-email.server'

/**
 * Sends an account a new confirmation link, which replaces any earlier one. Never throws: `false` means that no link
 * left, for a reason the log gives, and that another may be asked for at once.
 */
export async function sendVerificationLink(userId: number): Promise<boolean> {
  try {
    const user = await db.userAccount.findUnique({
      where: { id: userId },
      select: { email: true, congregationId: true, firstname: true, member: { select: { firstname: true } } },
    })
    if (user == null) {
      logger.warn('Confirmation link not sent: the account is gone', { userId })
      return false
    }

    const congregation = await resolveCongregation(user.congregationId)
    const token = await createEmailVerificationToken(userId)

    const sent = await sendVerificationEmail(
      userId,
      // An element, not a call: the sender renders it in the account's language, not in the visitor's.
      createElement(VerifyEmailTemplate, {
        email: user.email,
        firstname: displayFirstname(user) ?? undefined,
        token,
        baseUrl: congregation.baseUrl,
        platformName: congregation.displayName,
      }),
    )
    if (!sent) await discardEmailVerificationToken(token)
    return sent
  } catch (error) {
    logger.error('Confirmation link not sent', { userId, error })
    return false
  }
}
