import type { ReactNode } from 'react'
import * as m from '~/i18n/paraglide/messages'
import { resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { sendEmail } from '~/shared/infra/mailer.server'
import { accountLocale, runWithLocale } from '~/shared/utils/locale-scope.server'

export async function sendVerificationEmail(userId: number, email: ReactNode): Promise<boolean> {
  const user = await db.userAccount.findFirst({ where: { id: userId } })

  if (user == null) return false

  const congregation = await resolveCongregation(user.congregationId)

  // Addressed to this account alone: in its language, not in that of whoever set it off. Resend
  // renders `email` inside sendEmail, so the body follows too.
  return runWithLocale(accountLocale(user, congregation.locale), async () => {
    try {
      const sent = await sendEmail({
        to: user.email,
        from: congregation.emailFrom,
        subject: m.email_verify_subject(),
        react: email,
      })
      // Nothing leaves for an invented address (example.com…): the person must not be told to look for it.
      if (sent == null) logger.warn('Verification email not sent: the address is a placeholder', { userId })
      return sent != null
    } catch (error) {
      logger.error('Failed to send verification email', { userId, error })
      return false
    }
  })
}
