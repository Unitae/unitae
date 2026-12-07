import * as m from '~/i18n/paraglide/messages'
import { EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

/** What changed: turned on by its owner, turned off by its owner, or turned off by an administrator. */
export type TwoFactorChange = 'enabled' | 'disabled' | 'reset'

export default function TwoFactorChanged({
  email = 'test@email.com',
  firstname,
  change = 'disabled',
  platformName = 'Unitae',
}: {
  email: string
  firstname?: string
  change?: TwoFactorChange
  platformName?: string
}) {
  const body =
    change === 'enabled'
      ? m.email_two_factor_changed_enabled()
      : change === 'reset'
        ? m.email_two_factor_changed_reset()
        : m.email_two_factor_changed_disabled()

  return (
    <EmailLayout
      preview={m.email_two_factor_changed_preview()}
      heading={m.email_two_factor_changed_heading()}
      footer={m.email_two_factor_changed_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_two_factor_changed_greeting({ name: firstname ?? email })}</EmailText>
      <EmailText>{body}</EmailText>
      <EmailText>{m.email_two_factor_changed_regards()}</EmailText>
      <EmailText>{m.email_two_factor_changed_signature({ platformName })}</EmailText>
    </EmailLayout>
  )
}
