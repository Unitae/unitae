import * as m from '~/i18n/paraglide/messages'
import { EmailButton, EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

/** Within a week of their due day: the territories a holder has to return, and the day. */
export default function TerritoriesDue({
  email = 'test@email.com',
  firstname = 'Jean',
  when = 'in 7 days',
  date = 'Thursday, December 24',
  territories = ['Territory 12'],
  link = '/me/territories',
  baseUrl = 'https://unitae.example.com',
  platformName = 'Unitae',
}: {
  email: string
  firstname?: string
  /** The due day said from the day it is sent ("in 7 days"), in the reader's language. */
  when: string
  /** The day they are due back, written out in the reader's language. */
  date: string
  territories: string[]
  link: string
  baseUrl?: string
  platformName?: string
}) {
  return (
    <EmailLayout
      preview={m.email_territory_reminder_preview({ when })}
      heading={m.email_territory_reminder_heading({ when })}
      footer={m.email_programme_assigned_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_programme_assigned_greeting({ name: firstname ?? email })}</EmailText>
      <EmailText>{m.email_territory_reminder_body({ date })}</EmailText>
      {territories.map(territory => (
        <EmailText key={territory}>
          <strong>{territory}</strong>
        </EmailText>
      ))}
      <EmailButton href={`${baseUrl}${link}`}>
        {territories.length === 1 ? m.email_territory_reminder_button_one() : m.email_territory_reminder_button()}
      </EmailButton>
      <EmailText>{m.email_programme_assigned_regards()}</EmailText>
      <EmailText>{m.email_programme_assigned_team({ platformName })}</EmailText>
    </EmailLayout>
  )
}
