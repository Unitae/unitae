import { MailCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { data, Form, redirect } from 'react-router'
import { getLatestVerificationToken } from '~/features/authentication/server/email-verification.server'
import { guardVerificationEmail } from '~/features/authentication/server/rate-limit.server'
import { sendVerificationLink } from '~/features/authentication/server/send-verification-link.server'
import { commitSession, destroySession, getSession } from '~/features/authentication/server/session.server'
import * as m from '~/i18n/paraglide/messages'
import { getCongregationBrand } from '~/shared/domain/congregation.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import { AuthShell } from '~/shared/ui/AuthShell'
import { AUTH_SUBMIT, AuthMessage, AuthSignOut } from '~/shared/ui/auth-parts'
import { SubmitButton } from '~/shared/ui/SubmitButton'

import type { Route } from './+types/verify-email'

const RESEND_COOLDOWN_SECONDS = 60

export const meta: Route.MetaFunction = () => {
  return [{ title: `${m.verify_email_title()} - Unitae` }]
}

/** Seconds before another link may be sent: a minute after the last one. */
function secondsUntilResend(lastSentAt: Date | undefined): number {
  if (lastSentAt == null) return 0
  return Math.max(0, Math.ceil(RESEND_COOLDOWN_SECONDS - (Date.now() - lastSentAt.getTime()) / 1000))
}

export async function loader({ request }: Route.LoaderArgs) {
  const session = await getSession(request.headers.get('Cookie'))
  const rawUserId = session.get('userId')
  const userId = Number(rawUserId)

  if (!rawUserId || Number.isNaN(userId) || userId <= 0) {
    throw redirect('/login')
  }

  const user = await db.userAccount.findUnique({
    where: { id: userId },
    select: { email: true, active: true, emailVerifiedAt: true },
  })

  if (user == null || !user.active) {
    throw redirect('/login', { headers: { 'Set-Cookie': await destroySession(session) } })
  }

  if (user.emailVerifiedAt) {
    throw redirect('/')
  }

  const latest = await getLatestVerificationToken(userId)

  return data(
    {
      email: user.email,
      success: session.get('success'),
      error: session.get('error'),
      linkSent: latest != null,
      resendIn: secondsUntilResend(latest?.createdAt),
      congregation: await getCongregationBrand(request),
    },
    { headers: { 'Set-Cookie': await commitSession(session) } },
  )
}

/** Counts down from `seconds`, once a second, to 0. */
function useCountdown(seconds: number): number {
  const [left, setLeft] = useState(seconds)
  useEffect(() => {
    setLeft(seconds)
    if (seconds <= 0) return
    const started = Date.now()
    const timer = setInterval(() => {
      const rest = Math.max(0, seconds - Math.floor((Date.now() - started) / 1000))
      setLeft(rest)
      if (rest === 0) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [seconds])
  return left
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export default function VerifyEmailPage({ loaderData }: Route.ComponentProps) {
  const { email, success, error, linkSent, resendIn, congregation } = loaderData
  const wait = useCountdown(resendIn)

  return (
    <AuthShell
      congregation={congregation}
      icon={MailCheck}
      title={m.verify_email_title()}
      description={linkSent ? m.verify_email_message({ email }) : m.verify_email_message_no_link({ email })}
    >
      {error && <AuthMessage tone="error">{error}</AuthMessage>}
      {success && <AuthMessage tone="success">{success}</AuthMessage>}
      <Form method="post">
        <SubmitButton variant="outline" className={AUTH_SUBMIT} disabled={wait > 0}>
          {wait > 0 && m.verify_email_resend_wait({ time: clock(wait) })}
          {wait === 0 && (linkSent ? m.verify_email_resend() : m.verify_email_send())}
        </SubmitButton>
      </Form>
      <AuthSignOut>{m.verify_email_logout()}</AuthSignOut>
    </AuthShell>
  )
}

export async function action({ request }: Route.ActionArgs) {
  const session = await getSession(request.headers.get('Cookie'))
  const rawUserId = session.get('userId')
  const userId = Number(rawUserId)

  if (!rawUserId || Number.isNaN(userId) || userId <= 0) {
    throw redirect('/login')
  }

  const user = await db.userAccount.findUnique({
    where: { id: userId },
    select: { email: true, active: true, emailVerifiedAt: true, sessionEpoch: true },
  })
  // The checks of any signed-in page, which this one is not: a session ended elsewhere sends no more links.
  if (user == null || !user.active || Number(session.get('sessionEpoch') ?? 0) !== user.sessionEpoch) {
    throw redirect('/login')
  }
  if (user.emailVerifiedAt != null) throw redirect('/')

  // One link a minute: a second press, from another tab, is told to wait rather than sent another.
  const existingToken = await getLatestVerificationToken(userId)
  if (secondsUntilResend(existingToken?.createdAt) > 0) {
    session.flash('error', m.verify_email_rate_limited())
    return redirect('/verify-email', {
      headers: { 'Set-Cookie': await commitSession(session) },
    })
  }

  const gate = await guardVerificationEmail(user.email)
  if (gate.limited) {
    session.flash(
      'error',
      gate.reason === 'rate-limited' ? m.auth_day_limit_error() : m.auth_service_unavailable_error(),
    )
    return redirect('/verify-email', { headers: { 'Set-Cookie': await commitSession(session) } })
  }

  const sent = await sendVerificationLink(userId)

  if (sent) session.flash('success', m.verify_email_resent())
  else session.flash('error', m.auth_email_send_error())
  return redirect('/verify-email', {
    headers: { 'Set-Cookie': await commitSession(session) },
  })
}
