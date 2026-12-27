import VerifyEmailTemplate from '~/features/authentication/emails/verify-email'
import { resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import { displayFirstname } from '~/shared/utils/display-name'
import { createEmailVerificationToken } from './email-verification.server'
import { sendVerificationEmail } from './send-verification-email.server'

/**
 * Sends an account a new confirmation link, which replaces any earlier one. Returns whether the e-mail left: the link
 * exists either way, and the wait before another one runs from it.
 */
export async function sendVerificationLink(userId: number): Promise<boolean> {
  const user = await db.userAccount.findUnique({
    where: { id: userId },
    select: { email: true, congregationId: true, member: { select: { firstname: true } } },
  })
  if (user == null) return false

  const token = await createEmailVerificationToken(userId)
  const congregation = await resolveCongregation(user.congregationId)

  return sendVerificationEmail(
    userId,
    VerifyEmailTemplate({
      email: user.email,
      firstname: displayFirstname(user) ?? undefined,
      token,
      baseUrl: congregation.baseUrl,
      platformName: congregation.displayName,
    }),
  )
}
