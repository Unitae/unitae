import * as m from '~/i18n/paraglide/messages'
import { EmailButton, EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

/** A campaign is over and took back, on its own, the territories a holder had out for it. */
export default function CampaignTerritoriesReturned({
  email = 'test@email.com',
  firstname = 'Jean',
  campaign = 'Memorial',
  territories = ['Territory 12'],
  link = '/me/territories',
  baseUrl = 'https://unitae.example.com',
  platformName = 'Unitae',
}: {
  email: string
  firstname?: string
  campaign: string
  territories: string[]
  link: string
  baseUrl?: string
  platformName?: string
}) {
  return (
    <EmailLayout
      preview={m.email_territory_campaign_returned_preview({ campaign })}
      heading={m.email_territory_campaign_returned_heading()}
      footer={m.email_programme_assigned_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_programme_assigned_greeting({ name: firstname ?? email })}</EmailText>
      <EmailText>{m.email_territory_campaign_returned_body({ campaign })}</EmailText>
      {territories.map(territory => (
        <EmailText key={territory}>
          <strong>{territory}</strong>
        </EmailText>
      ))}
      <EmailButton href={`${baseUrl}${link}`}>{m.email_territory_reminder_button()}</EmailButton>
      <EmailText>{m.email_programme_assigned_regards()}</EmailText>
      <EmailText>{m.email_programme_assigned_team({ platformName })}</EmailText>
    </EmailLayout>
  )
}
