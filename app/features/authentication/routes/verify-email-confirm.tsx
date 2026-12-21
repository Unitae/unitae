import { Clock } from 'lucide-react'
import { Form, Link, redirect } from 'react-router'
import {
  consumeEmailVerificationToken,
  verifyEmailVerificationToken,
} from '~/features/authentication/server/email-verification.server'
import { buildTwoFactorChallengeUrl } from '~/features/authentication/server/post-login-redirect.server'
import {
  commitSession,
  establishAuthenticatedSession,
  getSession,
} from '~/features/authentication/server/session.server'
import { isTwoFactorEnabled } from '~/features/authentication/server/two-factor-status.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { getCongregationBrand, resolveCongregationFromRequest } from '~/shared/domain/congregation.server'
import { AuthShell } from '~/shared/ui/AuthShell'
import { AUTH_SUBMIT } from '~/shared/ui/auth-parts'
import { Button } from '~/shared/ui/button'
import { SubmitButton } from '~/shared/ui/SubmitButton'

import type { Route } from './+types/verify-email-confirm'

export const meta: Route.MetaFunction = () => {
  return [{ title: `${m.verify_email_title()} - Unitae` }]
}

/**
 * The account the link confirms, or null when the link can't be used here: unknown or expired token,
 * deactivated account, address already verified, or a host that belongs to another congregation.
 */
async function resolveConfirmableAccount(request: Request, token: string) {
  const user = await verifyEmailVerificationToken(token)
  if (user == null || !user.active || user.emailVerifiedAt != null) return null

  const urlCongregation = await resolveCongregationFromRequest(request)
  if (urlCongregation != null && urlCongregation.id !== user.congregationId) return null

  return user
}

// The GET only validates the token — it never consumes it, so link-prefetchers can't burn it.
// Consumption happens in the POST action, triggered by the user clicking the confirm button.
export async function loader({ request, params }: Route.LoaderArgs) {
  const user = await resolveConfirmableAccount(request, params.token ?? '')

  return { valid: user != null, email: user?.email ?? null, congregation: await getCongregationBrand(request) }
}

// Confirming also signs the person in: opening the link proves they hold the mailbox, the same proof a
// password reset asks for. Two-step verification still applies, since the mailbox is only one step.
export async function action({ request, params }: Route.ActionArgs) {
  const token = params.token ?? ''
  const user = await resolveConfirmableAccount(request, token)

  if (user == null || !(await consumeEmailVerificationToken(token))) {
    return { valid: false }
  }

  const session = await getSession(request.headers.get('Cookie'))

  if (Number(session.get('userId')) === user.id) {
    throw redirect('/')
  }

  if (await isTwoFactorEnabled(user.id)) {
    session.unset('userId')
    session.set('pending2faUserId', String(user.id))
    throw redirect(buildTwoFactorChallengeUrl('/'), { headers: { 'Set-Cookie': await commitSession(session) } })
  }

  session.unset('pending2faUserId')
  await establishAuthenticatedSession(session, user.id)

  audit({
    action: AuditAction.UserLogin,
    congregationId: user.congregationId,
    actorId: user.id,
    actorEmail: user.email,
    entityType: 'User',
    entityId: user.id,
  })

  throw redirect('/', { headers: { 'Set-Cookie': await commitSession(session) } })
}

/**
 * Whether to show the confirm form. The GET must have validated the token, and a POST must not
 * have since found it invalid (token expired/consumed between the GET and the click).
 */
export function isConfirmable(loaderData: { valid: boolean }, actionData?: { valid: boolean }): boolean {
  return loaderData.valid && actionData?.valid !== false
}

export default function VerifyEmailConfirmPage({ loaderData, actionData }: Route.ComponentProps) {
  const { email, congregation } = loaderData

  if (!isConfirmable(loaderData, actionData)) {
    return (
      <AuthShell
        congregation={congregation}
        icon={Clock}
        title={m.auth_link_expired_title()}
        description={m.verify_email_invalid_token()}
      >
        <Button asChild className={AUTH_SUBMIT}>
          <Link to="/verify-email">{m.verify_email_try_again()}</Link>
        </Button>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      congregation={congregation}
      title={m.verify_email_confirm_title()}
      description={email == null ? undefined : m.verify_email_confirm_prompt({ email })}
    >
      <Form method="post">
        <SubmitButton className={AUTH_SUBMIT}>{m.verify_email_confirm_button()}</SubmitButton>
      </Form>
    </AuthShell>
  )
}
