import { parseWithZod } from '@conform-to/zod/v4'
import QRCode from 'qrcode'
import { data, redirect } from 'react-router'
import { changePasswordSchema, twoFactorCodeSchema } from '~/features/authentication/schemas/login.schema'
import { isAccountInBreachScope } from '~/features/authentication/server/breach-scope.server'
import { changeAccountPassword } from '~/features/authentication/server/change-account-password.server'
import { confirmTwoFactorEnrollment } from '~/features/authentication/server/confirm-two-factor-enrollment.server'
import { disableTwoFactor } from '~/features/authentication/server/disable-two-factor.server'
import { checkNewPasswordPolicy } from '~/features/authentication/server/password-policy.server'
import {
  guardPasswordChangeAttempt,
  guardTwoFactorAttempt,
  type RateLimitReason,
  releasePasswordChangeAttempts,
  releaseTwoFactorAttempts,
} from '~/features/authentication/server/rate-limit.server'
import { endCurrentSessions } from '~/features/authentication/server/revoke-account-sessions.server'
import { sendTwoFactorChangedEmail } from '~/features/authentication/server/send-two-factor-changed-email.server'
import {
  commitSession,
  establishAuthenticatedSession,
  getSession,
} from '~/features/authentication/server/session.server'
import { startTwoFactorEnrollment } from '~/features/authentication/server/start-two-factor-enrollment.server'
import { buildOtpAuthUri } from '~/features/authentication/server/totp.server'
import { getTwoFactorStatus } from '~/features/authentication/server/two-factor-status.server'
import { verifyTwoFactorChallenge } from '~/features/authentication/server/verify-two-factor-challenge.server'
import type { PasswordResult } from '~/features/authentication/ui/PasswordDialog'
import { SecuritySettings } from '~/features/authentication/ui/SecuritySettings'
import type { TwoFactorResult } from '~/features/authentication/ui/TwoFactorDialogs'
import { HelpEntryButton } from '~/features/help'
import * as m from '~/i18n/paraglide/messages'
import { congregationContext, currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { AccountPage } from '~/shared/ui/AccountPage'
import type { Route } from './+types/security'

const SECRET_FIELDS = ['password', 'new_password', 'new_password_confirm']

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export const meta: Route.MetaFunction = () => {
  return [{ title: `${m.account_section_security()} - Unitae` }]
}

export async function loader({ context }: Route.LoaderArgs) {
  const account = context.get(currentAccountContext)
  const status = await withScopeFromContext(context, db => getTwoFactorStatus(db, account.id))
  return { twoFactorSince: status.enabledAt, timezone: context.get(congregationContext).timezone }
}

export default function SecurityPage({ loaderData }: Route.ComponentProps) {
  return (
    <AccountPage
      help={<HelpEntryButton slug="password" />}
      title={m.account_section_security()}
      subtitle={m.account_security_subtitle()}
    >
      <SecuritySettings twoFactorSince={loaderData.twoFactorSince} timezone={loaderData.timezone} />
    </AccountPage>
  )
}

type ActionContext = Route.ActionArgs['context']
type Actor = { id: number; email: string; congregationId: number }
type Session = Awaited<ReturnType<typeof getSession>>

/** Saved: the toast in the session, the dialog closes on `ok`. */
async function saved(session: Session, message: string) {
  session.flash('success', message)
  return data({ ok: true as const }, { headers: { 'Set-Cookie': await commitSession(session) } })
}

async function changePassword(context: ActionContext, session: Session, actor: Actor, formData: FormData) {
  const submission = parseWithZod(formData, { schema: changePasswordSchema })
  const refuse = (fieldErrors?: Record<string, string[]>, status = 400) =>
    data<PasswordResult>({ ok: false, reply: submission.reply({ fieldErrors, hideFields: SECRET_FIELDS }) }, status)
  if (submission.status !== 'success') return refuse()

  const { password, new_password: newPassword } = submission.value
  const checkBreached = await withScopeFromContext(context, db =>
    isAccountInBreachScope(db, actor.id, actor.congregationId),
  )
  const policyError = await checkNewPasswordPolicy(newPassword, { checkBreached })
  if (policyError) return refuse({ new_password: [policyError] })
  // The current password is checked against a per-account budget, like the TOTP challenge.
  const gate = await guardPasswordChangeAttempt(actor.id)
  if (gate.limited)
    return refuse({ password: [PASSWORD_GATE_MESSAGE[gate.reason]()] }, gate.reason === 'unavailable' ? 503 : 400)
  if (!(await changeAccountPassword(actor.id, password, newPassword))) {
    return refuse({ password: [m.account_password_wrong()] })
  }
  await releasePasswordChangeAttempts(actor.id)

  audit({
    action: AuditAction.PasswordChanged,
    congregationId: actor.congregationId,
    actorId: actor.id,
    entityType: 'User',
    entityId: actor.id,
  })
  // The change bumped the account's session epoch, revoking every other device. Re-stamp this cookie with the
  // fresh epoch so the acting device stays signed in.
  await establishAuthenticatedSession(session, actor.id)
  return saved(session, m.account_password_changed())
}

/** Ends every session of the account, then signs this one back in: the others have to sign in again. */
async function signOutOthers(session: Session, actor: Actor) {
  const ended = await endCurrentSessions(actor.id, Number(session.get('sessionEpoch') ?? 0))
  if (!ended) return data({ ok: false as const, error: m.account_session_stale() }, 409)

  await establishAuthenticatedSession(session, actor.id)
  audit({
    action: AuditAction.UserSessionsEnded,
    congregationId: actor.congregationId,
    actorId: actor.id,
    entityType: 'User',
    entityId: actor.id,
  })
  return saved(session, m.account_devices_done())
}

/** The outcome of checking the current authenticator code: `ok`, `wrong`, or the reason the budget refused it. */
type TwoFactorProof = 'ok' | 'wrong' | RateLimitReason

const PASSWORD_GATE_MESSAGE: Record<RateLimitReason, () => string> = {
  'rate-limited': m.account_password_rate_limit_error,
  unavailable: m.auth_service_unavailable_error,
}

const TWO_FACTOR_GATE_MESSAGE: Record<RateLimitReason, () => string> = {
  'rate-limited': m.auth_2fa_challenge_rate_limit_error,
  unavailable: m.auth_service_unavailable_error,
}

/** A refused proof: an outage is a server-side failure (503), a wrong code or a spent budget a client one (400). */
function twoFactorRefusal(proof: Exclude<TwoFactorProof, 'ok'>) {
  if (proof === 'wrong') return data<TwoFactorResult>({ ok: false, error: m.account_2fa_wrong_code() }, 400)
  return data<TwoFactorResult>(
    { ok: false, error: TWO_FACTOR_GATE_MESSAGE[proof]() },
    proof === 'unavailable' ? 503 : 400,
  )
}

/**
 * Checks the current authenticator code before a 2FA change, against the same per-account budget as the login
 * challenge. A correct code spends its time step, as at login, and releases the budget. `unavailable` means Redis
 * could not be asked, so the code is not checked at all.
 */
async function proveCurrentTwoFactor(userId: number, code: unknown): Promise<TwoFactorProof> {
  const gate = await guardTwoFactorAttempt(userId)
  if (gate.limited) return gate.reason
  const proof = twoFactorCodeSchema.safeParse({ code })
  if (!proof.success || !(await verifyTwoFactorChallenge(userId, proof.data.code))) return 'wrong'
  await releaseTwoFactorAttempts(userId)
  return 'ok'
}

async function setupStep(actor: Actor, secret: string, error?: string, headers?: HeadersInit) {
  const qrDataUrl = await QRCode.toDataURL(buildOtpAuthUri(actor.email, secret))
  return data<TwoFactorResult>(
    { ok: false, setup: { secret, qrDataUrl }, error },
    { status: error ? 400 : 200, headers },
  )
}

async function startTwoFactor(context: ActionContext, session: Session, actor: Actor, formData: FormData) {
  // Re-enrolling regenerates the secret and resets `twoFactorEnabledAt` to null, which disarms the login gate.
  // So when it is already on, require proof of the current factor first — otherwise a hijacked session could
  // silently switch it off, defeating the guarantee the 'disable' intent enforces.
  const status = await withScopeFromContext(context, db => getTwoFactorStatus(db, actor.id))
  if (status.enabled) {
    const proof = await proveCurrentTwoFactor(actor.id, formData.get('code'))
    if (proof !== 'ok') return twoFactorRefusal(proof)
  }
  const { secret, disarmed } = await withScopeFromContext(context, db =>
    startTwoFactorEnrollment(db, actor.id, actor.email),
  )
  if (!disarmed) return setupStep(actor, secret)

  // Restarting an enabled account disarmed its second step: it is handled as turning it off. The other sessions
  // ended with the write, this one stays signed in, the audit entry is the same, and the owner is told.
  audit({
    action: AuditAction.TwoFactorDisabled,
    congregationId: actor.congregationId,
    actorId: actor.id,
    entityType: 'User',
    entityId: actor.id,
  })
  await establishAuthenticatedSession(session, actor.id)
  await sendTwoFactorChangedEmail(actor.id, 'disabled')
  return setupStep(actor, secret, undefined, { 'Set-Cookie': await commitSession(session) })
}

async function confirmTwoFactor(context: ActionContext, session: Session, actor: Actor, formData: FormData) {
  const secret = String(formData.get('secret') ?? '')
  const submission = twoFactorCodeSchema.safeParse({ code: formData.get('code') })
  const confirmed =
    submission.success &&
    (await withScopeFromContext(context, db => confirmTwoFactorEnrollment(db, actor.id, submission.data.code)))
  if (!confirmed) return setupStep(actor, secret, m.account_2fa_wrong_code())

  audit({
    action: AuditAction.TwoFactorEnabled,
    congregationId: actor.congregationId,
    actorId: actor.id,
    entityType: 'User',
    entityId: actor.id,
  })
  // Arming the second step ended the account's other sessions; this one stays signed in, and its owner is told.
  await establishAuthenticatedSession(session, actor.id)
  await sendTwoFactorChangedEmail(actor.id, 'enabled')
  return saved(session, m.account_2fa_enabled())
}

async function disableTwoFactorFor(context: ActionContext, session: Session, actor: Actor, formData: FormData) {
  const proof = await proveCurrentTwoFactor(actor.id, formData.get('code'))
  if (proof !== 'ok') return twoFactorRefusal(proof)

  await withScopeFromContext(context, db => disableTwoFactor(db, actor.id))
  audit({
    action: AuditAction.TwoFactorDisabled,
    congregationId: actor.congregationId,
    actorId: actor.id,
    entityType: 'User',
    entityId: actor.id,
  })
  // Turning the second step off ended the account's other sessions; this one stays signed in, and its owner is told.
  await establishAuthenticatedSession(session, actor.id)
  await sendTwoFactorChangedEmail(actor.id, 'disabled')
  return saved(session, m.account_2fa_disabled())
}

export async function action({ request, context }: Route.ActionArgs) {
  const actor = context.get(currentAccountContext)
  const session = await getSession(request.headers.get('Cookie'))
  const formData = await request.formData()
  const intent = formData.get('intent')

  if (intent === 'password') return changePassword(context, session, actor, formData)
  if (intent === 'sign-out-others') return signOutOthers(session, actor)
  if (intent === 'start') return startTwoFactor(context, session, actor, formData)
  if (intent === 'confirm') return confirmTwoFactor(context, session, actor, formData)
  if (intent === 'disable') return disableTwoFactorFor(context, session, actor, formData)
  return redirect('/me/security')
}
