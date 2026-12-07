import { createElement } from 'react'
import ResetPassword from '~/features/authentication/emails/reset-password'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { displayFirstname } from '~/shared/utils/display-name'
import { createPasswordResetToken } from './invalidate-account-password.server'
import { guardPasswordResetRequest } from './rate-limit.server'
import { sendResetAccountPasswordEmail } from './send-reset-account-password-email.server'

export type RequestPasswordResetResult =
  | { status: 'rate-limited' }
  | { status: 'unavailable' }
  | { status: 'processed' }

/**
 * Orchestrates a password-reset request. The caller flashes the same success message for every result, so a client
 * cannot tell a known email from an unknown one. Only `unavailable` (the limiter could not be reached) and
 * `rate-limited` are allowed to diverge, and both are decided before anything depends on the address.
 *
 * The attempt is counted BEFORE anything depends on whether the address has an account, so unknown emails consume
 * the same reset budget (otherwise the presence or absence of rate-limiting would reveal which addresses belong to
 * accounts). The answer does not wait for the rest: the account lookup, the token and the e-mail run after it, so the
 * reply's timing does not reveal whether the address exists. A failure there is logged, and the person asks again.
 */
export async function requestPasswordReset(
  email: string,
  clientIp: string | undefined,
): Promise<RequestPasswordResetResult> {
  const emailStr = email.toLowerCase()

  const guard = await guardPasswordResetRequest(emailStr, clientIp)
  if (guard.limited) {
    // An outage is decided before any lookup, so reporting it reveals nothing about the address.
    return { status: guard.reason }
  }

  void sendResetIfAccountExists(emailStr)
  return { status: 'processed' }
}

type ResetStep = 'lookup' | 'token' | 'congregation' | 'send'

/**
 * Runs after the answer, from `requestPasswordReset`: never await it on the request path. It does not throw; every
 * failure is logged with the step it reached and what is known of the request.
 */
async function sendResetIfAccountExists(emailStr: string): Promise<void> {
  let step: ResetStep = 'lookup'
  let userId: number | undefined
  try {
    const user = await db.userAccount.findFirst({
      where: { email: emailStr },
      include: { member: { select: { firstname: true } } },
    })
    if (user == null) return
    userId = user.id

    // Keep any link already sent: a new request must not cancel the one the user may be opening.
    step = 'token'
    const token = await createPasswordResetToken(user.id, undefined, { keepPending: true })
    // Recorded once the token exists and before the e-mail goes out, so a failed send does not lose the request.
    audit({
      action: AuditAction.PasswordResetRequested,
      congregationId: user.congregationId,
      actorId: user.id,
      entityType: 'User',
      entityId: user.id,
    })

    step = 'congregation'
    const congregation = await resolveCongregation(user.congregationId)

    step = 'send'
    const sent = await sendResetAccountPasswordEmail(
      user.id,
      createElement(ResetPassword, {
        email: user.email,
        firstname: displayFirstname(user) ?? undefined,
        token,
        baseUrl: congregation.baseUrl,
        platformName: congregation.displayName,
      }),
    )
    // The sender logs its own send failures; false here also covers an account that vanished between the lookups.
    if (!sent) logger.warn('Password reset e-mail not sent', { userId: user.id })
  } catch (error) {
    logger.error('Password reset request failed after the answer', { email: emailStr, userId, step, error })
  }
}
