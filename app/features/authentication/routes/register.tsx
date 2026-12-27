import { getFormProps, getInputProps, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { data, Form, Link, redirect } from 'react-router'
import { registerSchema } from '~/features/authentication/schemas/login.schema'
import { needSetupProcess } from '~/features/authentication/server/need-setup-process.server'
import { checkNewPasswordPolicy } from '~/features/authentication/server/password-policy.server'
import { guardRegistration } from '~/features/authentication/server/rate-limit.server'
import { registerCongregation } from '~/features/authentication/server/register-congregation.server'
import { sendVerificationLink } from '~/features/authentication/server/send-verification-link.server'
import {
  commitSession,
  establishAuthenticatedSession,
  getSession,
} from '~/features/authentication/server/session.server'
import { LocaleField } from '~/features/authentication/ui/LocaleField'
import * as m from '~/i18n/paraglide/messages'
import type { locales } from '~/i18n/paraglide/runtime'
import logger from '~/shared/infra/logger.server'
import { isEmailConfigured } from '~/shared/infra/mailer.server'
import { AuthShell } from '~/shared/ui/AuthShell'
import { AUTH_SUBMIT, AuthField, AuthMessage } from '~/shared/ui/auth-parts'
import { Input } from '~/shared/ui/input'
import { PasswordInput } from '~/shared/ui/PasswordInput'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { getClientIp } from '~/shared/utils/get-client-ip'
import { slugify } from '~/shared/utils/slugify'
import { cn } from '~/shared/utils/utils'
import type { Route } from './+types/register'

export const meta: Route.MetaFunction = () => {
  return [{ title: `${m.auth_register_page_title()} - Unitae` }]
}

// Self-registration exists only in multi-tenant mode. The action needs this check as much as the
// loader: React Router does not run the loader before an action.
function requireMultiTenant() {
  if (process.env.UNITAE_MULTI_TENANT !== 'true') {
    throw redirect('/login')
  }
}

export function loader(_args: Route.LoaderArgs) {
  requireMultiTenant()
  return null
}

export default function RegisterPage({ actionData }: Route.ComponentProps) {
  const [form, fields] = useForm({
    lastResult: actionData,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: registerSchema })
    },
  })

  return (
    <AuthShell congregation={null} title={m.auth_register_page_title()}>
      {form.errors && <AuthMessage tone="error">{form.errors[0]}</AuthMessage>}
      <Form method="post" className="flex flex-col gap-4" {...getFormProps(form)}>
        <AuthField
          id={fields['congregation-name'].id}
          label={m.auth_register_congregation_name_label()}
          errorId={fields['congregation-name'].errorId}
          errors={fields['congregation-name'].errors}
        >
          <Input {...getInputProps(fields['congregation-name'], { type: 'text' })} autoFocus={true} />
        </AuthField>
        <LocaleField
          id={fields.locale.id}
          name={fields.locale.name}
          initialValue={fields.locale.initialValue}
          label={m.auth_register_locale_label()}
          help={m.auth_register_locale_help()}
        />
        <AuthField
          id={fields.email.id}
          label={m.auth_register_admin_email_label()}
          errorId={fields.email.errorId}
          errors={fields.email.errors}
        >
          <Input {...getInputProps(fields.email, { type: 'email' })} autoComplete="email" />
        </AuthField>
        <AuthField
          id={fields.password.id}
          label={m.auth_register_password_label()}
          help={m.auth_password_help()}
          errorId={fields.password.errorId}
          errors={fields.password.errors}
        >
          <PasswordInput {...getInputProps(fields.password, { type: 'password' })} autoComplete="new-password" />
        </AuthField>
        <SubmitButton className={cn('mt-1', AUTH_SUBMIT)}>{m.auth_register_submit()}</SubmitButton>
      </Form>
      <p className="text-faint text-sm">
        {m.auth_register_existing_account()}{' '}
        <Link to="/login" className="text-brand-text underline-offset-4 hover:underline">
          {m.auth_register_login_link()}
        </Link>
      </p>
    </AuthShell>
  )
}

export async function action({ request }: Route.ActionArgs) {
  requireMultiTenant()

  const submission = parseWithZod(await request.formData(), { schema: registerSchema })

  if (submission.status !== 'success') {
    return data(submission.reply(), { status: 400 })
  }

  const congregationName = submission.value['congregation-name'].trim()
  const locale = submission.value.locale as (typeof locales)[number]
  const email = submission.value.email.trim()
  const password = submission.value.password

  // Brand-new congregation, no policy configured yet: zxcvbn strength only.
  const policyError = await checkNewPasswordPolicy(password, { checkBreached: false })
  if (policyError) {
    return data(submission.reply({ fieldErrors: { password: [policyError] } }), { status: 400 })
  }

  // Every refusal keeps what was typed, and is said under the field it concerns.
  const slug = slugify(congregationName, locale)
  if (slug.length < 2) {
    const fieldErrors = { 'congregation-name': [m.auth_register_slug_invalid_error()] }
    return data(submission.reply({ fieldErrors }), { status: 400 })
  }

  // Counted once the form is right, so a typo costs nothing.
  const gate = await guardRegistration(getClientIp(request))
  if (gate.limited) {
    const [error, status] =
      gate.reason === 'rate-limited'
        ? [m.auth_register_rate_limit_error(), 429]
        : [m.auth_service_unavailable_error(), 503]
    return data(submission.reply({ formErrors: [error] }), { status })
  }

  // The admin confirms the address before using the congregation, except where that could lock out everyone: an
  // instance that sends no e-mail, and the first account of a new one, trusted as on the setup page.
  const emailConfirmed = !isEmailConfigured() || (await needSetupProcess())
  const result = await registerCongregation(congregationName, slug, email, password, locale, { emailConfirmed })

  if ('error' in result) {
    const reply =
      result.error === 'email_taken'
        ? submission.reply({ fieldErrors: { email: [m.auth_register_email_taken_error()] } })
        : submission.reply({ formErrors: [m.auth_register_generic_error()] })
    // Answered as data, like every refusal here: the page keeps the form and says what happened.
    return data(reply, { status: result.error === 'email_taken' ? 409 : 400 })
  }

  const session = await getSession(request.headers.get('Cookie'))

  await establishAuthenticatedSession(session, result.userId)

  if (!emailConfirmed && !(await sendConfirmation(result.userId))) session.flash('error', m.auth_email_send_error())

  return redirect(emailConfirmed ? '/' : '/verify-email', {
    headers: { 'Set-Cookie': await commitSession(session) },
  })
}

// The congregation exists by now: whatever goes wrong here, the next page says so and offers another link.
async function sendConfirmation(userId: number): Promise<boolean> {
  try {
    return await sendVerificationLink(userId)
  } catch (error) {
    logger.error('Congregation registered, but its confirmation link failed', { userId, error })
    return false
  }
}
